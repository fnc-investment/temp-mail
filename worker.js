// Temp Mail Worker — tempmailbd.privatedns.org
// ForwardEmail.net webhook -> Workers KV -> JSON API for the static site.
//
// Bindings / secrets expected (see SETUP_BN.md):
//   MAIL_KV         Workers KV namespace binding
//   WEBHOOK_SECRET  secret string; webhook must send it as ?key=... or
//                   X-Webhook-Secret header. If unset, webhook is open
//                   (not recommended).
//
// Routes:
//   POST   /webhook?key=SECRET&attachments=false&raw=false
//   GET    /api/messages?address=user@tempmailbd.privatedns.org
//   GET    /api/messages/{id}?address=user@tempmailbd.privatedns.org
//   DELETE /api/messages/{id}?address=user@tempmailbd.privatedns.org
//   DELETE /api/messages?address=user@tempmailbd.privatedns.org   (clear inbox)
//   GET    /            health check

const DOMAIN = "tempmailbd.privatedns.org";
const TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const MAX_MESSAGES_PER_ADDRESS = 50;
const MAX_BODY_CHARS = 200000; // truncate stored text/html
const ALLOWED_ORIGINS = new Set([
  "https://fnc-investment.github.io",
  "http://localhost:8000",
  "http://127.0.0.1:8000",
]);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const cors = corsHeaders(request);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    try {
      if (url.pathname === "/" && request.method === "GET") {
        return json({ ok: true, service: "tempmailbd", domain: DOMAIN }, 200, cors);
      }
      if (url.pathname === "/webhook" && request.method === "POST") {
        return await handleWebhook(request, env, url);
      }
      if (url.pathname === "/api/messages" && request.method === "GET") {
        return await listMessages(env, url, cors);
      }
      if (url.pathname === "/api/messages" && request.method === "DELETE") {
        return await clearInbox(env, url, cors);
      }
      const m = url.pathname.match(/^\/api\/messages\/([A-Za-z0-9-]+)$/);
      if (m && request.method === "GET") {
        return await getMessage(env, url, m[1], cors);
      }
      if (m && request.method === "DELETE") {
        return await deleteMessage(env, url, m[1], cors);
      }
      return json({ error: "not found" }, 404, cors);
    } catch (err) {
      return json({ error: String(err && err.message || err) }, 500, cors);
    }
  },
};

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allow = ALLOWED_ORIGINS.has(origin) ? origin : "https://fnc-investment.github.io";
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Methods": "GET, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function json(data, status, cors) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cors },
  });
}

function normalizeAddress(raw) {
  if (!raw) return null;
  const addr = String(raw).trim().toLowerCase();
  // local part: letters, digits, dot, underscore, hyphen, plus
  const re = new RegExp("^[a-z0-9._+\\-]{1,64}@" + DOMAIN.replace(/\./g, "\\.") + "$");
  return re.test(addr) ? addr : null;
}

function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// ---------- Webhook (ForwardEmail.net) ----------
// Payload is mailparser simpleParser JSON plus ForwardEmail extras:
//   from: { value: [{address, name}], text }, to/cc similar,
//   subject, text, html, date, messageId,
//   recipients: ["user@tempmailbd.privatedns.org", ...],
//   session: { recipient, sender, arrivalDate, ... },
//   attachments: [...] (excluded via ?attachments=false),
//   raw: "..."        (excluded via ?raw=false)
async function handleWebhook(request, env, url) {
  if (env.WEBHOOK_SECRET) {
    const given = url.searchParams.get("key") || request.headers.get("X-Webhook-Secret") || "";
    if (!timingSafeEqual(given, env.WEBHOOK_SECRET)) {
      // 403 = permanent reject at ForwardEmail (no endless retries)
      return new Response("forbidden", { status: 403 });
    }
  }

  let payload;
  try {
    payload = await request.json();
  } catch (e) {
    return new Response("bad json", { status: 403 });
  }

  const recipients = collectRecipients(payload);
  if (!recipients.length) {
    // Not for our domain; accept so ForwardEmail does not retry forever.
    return new Response("ignored", { status: 200 });
  }

  const now = new Date();
  const message = {
    id: crypto.randomUUID(),
    from: parseFrom(payload),
    subject: truncate(payload.subject || "(no subject)", 500),
    text: truncate(payload.text || "", MAX_BODY_CHARS),
    html: truncate(typeof payload.html === "string" ? payload.html : "", MAX_BODY_CHARS),
    date: payload.date || (payload.session && payload.session.arrivalDate) || now.toISOString(),
    receivedAt: now.toISOString(),
    messageId: payload.messageId || null,
    attachments: Array.isArray(payload.attachments)
      ? payload.attachments.slice(0, 20).map(a => ({
          filename: a.filename || null,
          contentType: a.contentType || null,
          size: a.size || null,
        }))
      : [],
  };
  // Raw MIME fallback: if parsed fields are empty but raw exists, keep a slice.
  if (!message.text && !message.html && typeof payload.raw === "string") {
    message.text = truncate(payload.raw, MAX_BODY_CHARS);
  }

  for (const address of recipients) {
    await storeMessage(env, address, message);
  }
  return new Response("ok", { status: 200 });
}

function collectRecipients(payload) {
  const out = new Set();
  const add = (v) => {
    const a = normalizeAddress(v);
    if (a) out.add(a);
  };
  if (Array.isArray(payload.recipients)) payload.recipients.forEach(add);
  if (payload.session) add(payload.session.recipient);
  const addField = (field) => {
    if (!field) return;
    if (typeof field === "string") { add(field); return; }
    if (Array.isArray(field.value)) field.value.forEach(v => add(v && v.address));
  };
  addField(payload.to);
  addField(payload.cc);
  return [...out];
}

function parseFrom(payload) {
  const f = payload.from;
  if (f && Array.isArray(f.value) && f.value[0]) {
    return { address: f.value[0].address || "", name: f.value[0].name || "" };
  }
  if (f && typeof f.text === "string") return { address: f.text, name: "" };
  if (payload.session && payload.session.sender) {
    return { address: payload.session.sender, name: "" };
  }
  return { address: "", name: "" };
}

function truncate(s, n) {
  s = String(s == null ? "" : s);
  return s.length > n ? s.slice(0, n) : s;
}

async function storeMessage(env, address, message) {
  const msgKey = "msg:" + address + ":" + message.id;
  await env.MAIL_KV.put(msgKey, JSON.stringify({ ...message, to: address }),
    { expirationTtl: TTL_SECONDS });

  const indexKey = "index:" + address;
  let index = [];
  try { index = JSON.parse(await env.MAIL_KV.get(indexKey)) || []; } catch (e) {}
  if (!Array.isArray(index)) index = [];
  index.unshift({
    id: message.id,
    from: message.from,
    subject: message.subject,
    intro: truncate((message.text || "").replace(/\s+/g, " ").trim(), 140),
    date: message.date,
    receivedAt: message.receivedAt,
  });
  // Cap inbox size; drop oldest message bodies too.
  const dropped = index.splice(MAX_MESSAGES_PER_ADDRESS);
  for (const d of dropped) {
    await env.MAIL_KV.delete("msg:" + address + ":" + d.id);
  }
  await env.MAIL_KV.put(indexKey, JSON.stringify(index), { expirationTtl: TTL_SECONDS });
}

// ---------- API ----------
function requireAddress(url, cors) {
  const address = normalizeAddress(url.searchParams.get("address"));
  if (!address) {
    return { error: json({ error: "valid address@" + DOMAIN + " required" }, 400, cors) };
  }
  return { address };
}

async function listMessages(env, url, cors) {
  const { address, error } = requireAddress(url, cors);
  if (error) return error;
  let index = [];
  try { index = JSON.parse(await env.MAIL_KV.get("index:" + address)) || []; } catch (e) {}
  if (!Array.isArray(index)) index = [];
  return json({ address, messages: index }, 200, cors);
}

async function getMessage(env, url, id, cors) {
  const { address, error } = requireAddress(url, cors);
  if (error) return error;
  const raw = await env.MAIL_KV.get("msg:" + address + ":" + id);
  if (!raw) return json({ error: "message not found or expired" }, 404, cors);
  return new Response(raw, {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cors },
  });
}

async function deleteMessage(env, url, id, cors) {
  const { address, error } = requireAddress(url, cors);
  if (error) return error;
  await env.MAIL_KV.delete("msg:" + address + ":" + id);
  const indexKey = "index:" + address;
  let index = [];
  try { index = JSON.parse(await env.MAIL_KV.get(indexKey)) || []; } catch (e) {}
  if (Array.isArray(index)) {
    index = index.filter(m => m.id !== id);
    await env.MAIL_KV.put(indexKey, JSON.stringify(index), { expirationTtl: TTL_SECONDS });
  }
  return json({ ok: true }, 200, cors);
}

async function clearInbox(env, url, cors) {
  const { address, error } = requireAddress(url, cors);
  if (error) return error;
  const indexKey = "index:" + address;
  let index = [];
  try { index = JSON.parse(await env.MAIL_KV.get(indexKey)) || []; } catch (e) {}
  if (Array.isArray(index)) {
    for (const m of index) await env.MAIL_KV.delete("msg:" + address + ":" + m.id);
  }
  await env.MAIL_KV.delete(indexKey);
  return json({ ok: true }, 200, cors);
}
