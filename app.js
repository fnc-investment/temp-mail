// Temp Mail — own domain primary (Cloudflare Worker API), mail.tm fallback
// while WORKER_URL is not set yet. After deploying the Worker (SETUP_BN.md),
// paste its URL below, e.g. "https://tempmailbd.<account>.workers.dev".
const WORKER_URL = "https://tempmailbd-inbox.golpobuzzbd24.workers.dev";
const OWN_DOMAIN = "tempmailbd.2bd.net";
// Domains verified working (MX/TXT saved + test mail arrived). The
// Worker /api/domains list is the live source; this is the fallback.
let OWN_DOMAINS = [OWN_DOMAIN];
const MAILTM_API = "https://api.mail.tm";

const $ = id => document.getElementById(id);
let mode = WORKER_URL ? "own" : "mailtm";
let address = localStorage.getItem("tm_address") || null;
let mailtm = JSON.parse(localStorage.getItem("tm_account") || "null");
let token = null, domain = null, currentMsgId = null, timer = null;

if (localStorage.getItem("tm_theme") === "dark") document.body.classList.add("dark");
$("themeBtn").onclick = () => {
  document.body.classList.toggle("dark");
  localStorage.setItem("tm_theme", document.body.classList.contains("dark") ? "dark" : "light");
};

function status(t) { $("status").textContent = t; }
function rand(n) { const c = "abcdefghijklmnopqrstuvwxyz0123456789"; let s = ""; const a = new Uint32Array(n); crypto.getRandomValues(a); a.forEach(x => s += c[x % c.length]); return s; }
function esc(s) { const d = document.createElement("div"); d.textContent = s || ""; return d.innerHTML; }
function fmtDate(d) { const t = new Date(d); return isNaN(t) ? "" : t.toLocaleString("bn-BD"); }

// ---------- own-domain (Worker) ----------
async function workerApi(path, opts = {}) {
  let res;
  try { res = await fetch(WORKER_URL + path, opts); }
  catch (e) { throw new Error("নেটওয়ার্ক সমস্যা, ইন্টারনেট সংযোগ দেখো"); }
  if (res.status === 409) throw new Error("এই নামটা আগেই নেওয়া হয়েছে, অন্য নাম দাও");
  if (!res.ok) throw new Error("সমস্যা হয়েছে (" + res.status + ")");
  return res.json();
}

function selectedDomain() {
  const sel = $("domainSelect");
  return (sel && OWN_DOMAINS.includes(sel.value)) ? sel.value : OWN_DOMAIN;
}

function showDomainOptions() {
  const sel = $("domainSelect");
  if (!sel) return;
  sel.innerHTML = "";
  OWN_DOMAINS.forEach(d => {
    const o = document.createElement("option");
    o.value = d; o.textContent = "@" + d;
    sel.appendChild(o);
  });
  sel.value = selectedDomain();
  $("domainLabel").textContent = "@" + sel.value;
}

// Addresses are claimed on the server and never generated again:
// random ones are retried server-side until unique, custom names
// that were already claimed are rejected.
async function setOwnAddress(username) {
  status("ঠিকানা তৈরি হচ্ছে...");
  const j = await workerApi("/api/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: username || undefined, domain: selectedDomain() }),
  });
  address = j.address;
  localStorage.setItem("tm_address", address);
  $("address").value = address;
  $("domainLabel").textContent = "@" + j.domain;
  const sel = $("domainSelect"); if (sel) sel.value = j.domain;
  status("ঠিকানা তৈরি ✅ এই ঠিকানায় মেইল পাঠালে ইনবক্সে আসবে");
}

// ---------- mail.tm fallback ----------
async function mailtmApi(path, opts = {}) {
  const headers = { "Content-Type": "application/json", "Accept": "application/ld+json", ...(opts.headers || {}) };
  if (token && !opts.noAuth) headers.Authorization = "Bearer " + token;
  let res;
  try { res = await fetch(MAILTM_API + path, { ...opts, headers }); }
  catch (e) { throw new Error("নেটওয়ার্ক সমস্যা, ইন্টারনেট সংযোগ দেখো"); }
  if (res.status === 429) throw new Error("অনেক বেশি অনুরোধ হয়ে গেছে, এক মিনিট অপেক্ষা করো");
  if (!res.ok) {
    let detail = "";
    try { const j = await res.json(); detail = j["hydra:description"] || j.detail || j.message || ""; } catch (e) {}
    throw new Error(detail || ("সমস্যা হয়েছে (" + res.status + ")"));
  }
  if (res.status === 204) return null;
  return res.json();
}

async function mailtmCreate(username) {
  if (!domain) {
    const j = await mailtmApi("/domains", { noAuth: true });
    const list = (j["hydra:member"] || []).filter(d => d.isActive && !d.isPrivate);
    if (!list.length) throw new Error("এখন কোনো ডোমেইন পাওয়া যাচ্ছে না, পরে চেষ্টা করো");
    domain = list[0].domain;
    $("domainLabel").textContent = "@" + domain;
  }
  const addr = (username || ("user" + rand(10))) + "@" + domain;
  const password = rand(20);
  status("ঠিকানা তৈরি হচ্ছে...");
  const acc = await mailtmApi("/accounts", { method: "POST", noAuth: true, body: JSON.stringify({ address: addr, password }) });
  mailtm = { id: acc.id, address: addr, password };
  localStorage.setItem("tm_account", JSON.stringify(mailtm));
  await mailtmLogin();
  status("নতুন ঠিকানা তৈরি হয়েছে ✅");
}

async function mailtmLogin() {
  const j = await mailtmApi("/token", { method: "POST", noAuth: true, body: JSON.stringify({ address: mailtm.address, password: mailtm.password }) });
  token = j.token;
  address = mailtm.address;
  $("address").value = address;
}

// ---------- inbox (both modes) ----------
async function loadInbox() {
  try {
    let msgs;
    if (mode === "own") {
      if (!address) return;
      const j = await workerApi("/api/messages?address=" + encodeURIComponent(address));
      msgs = (j.messages || []).map(m => ({
        id: m.id,
        fromName: (m.from && (m.from.name || m.from.address)) || "",
        subject: m.subject, intro: m.intro, date: m.receivedAt || m.date,
      }));
    } else {
      if (!token) return;
      const j = await mailtmApi("/messages");
      msgs = (j["hydra:member"] || []).map(m => ({
        id: m.id,
        fromName: (m.from && (m.from.name || m.from.address)) || "",
        subject: m.subject, intro: m.intro, date: m.createdAt,
      }));
    }
    $("count").textContent = msgs.length ? "(" + msgs.length + ")" : "";
    $("inbox").innerHTML = msgs.length ? "" : '<p class="empty">এখনো কোনো মেইল আসেনি। এই ঠিকানায় মেইল পাঠালে এখানে দেখাবে।</p>';
    msgs.forEach(m => {
      const div = document.createElement("div");
      div.className = "msg";
      div.innerHTML = '<div class="from">' + esc(m.fromName) + '</div>' +
        '<div class="subj">' + esc(m.subject || "(বিষয় নেই)") + '</div>' +
        '<div class="intro">' + esc(m.intro || "") + '</div>' +
        '<div class="intro">' + esc(fmtDate(m.date)) + '</div>';
      div.onclick = () => openMessage(m.id);
      $("inbox").appendChild(div);
    });
  } catch (e) { status("ইনবক্স লোড হয়নি: " + e.message); }
}

async function openMessage(id) {
  try {
    let subject, fromAddr, date, text, html;
    if (mode === "own") {
      const m = await workerApi("/api/messages/" + id + "?address=" + encodeURIComponent(address));
      subject = m.subject; fromAddr = m.from && m.from.address;
      date = m.receivedAt || m.date; text = m.text; html = m.html || "";
    } else {
      const m = await mailtmApi("/messages/" + id);
      subject = m.subject; fromAddr = m.from && m.from.address;
      date = m.createdAt; text = m.text;
      html = Array.isArray(m.html) ? m.html.join("") : (m.html || "");
    }
    currentMsgId = id;
    $("viewer").classList.remove("hidden");
    $("msgSubject").textContent = subject || "(বিষয় নেই)";
    $("msgMeta").textContent = "প্রেরক: " + (fromAddr || "") + " • " + fmtDate(date);
    $("msgText").textContent = text || "(লেখা নেই, HTML দেখো)";
    $("msgHtml").srcdoc = html;
    $("msgHtml").classList.add("hidden");
    $("msgText").classList.remove("hidden");
    $("viewer").scrollIntoView({ behavior: "smooth" });
  } catch (e) { status("মেইল খোলা যায়নি: " + e.message); }
}

$("toggleHtmlBtn").onclick = () => { $("msgHtml").classList.toggle("hidden"); $("msgText").classList.toggle("hidden"); };
$("backBtn").onclick = () => $("viewer").classList.add("hidden");
$("deleteMsgBtn").onclick = async () => {
  if (!currentMsgId) return;
  try {
    if (mode === "own") await workerApi("/api/messages/" + currentMsgId + "?address=" + encodeURIComponent(address), { method: "DELETE" });
    else await mailtmApi("/messages/" + currentMsgId, { method: "DELETE" });
    $("viewer").classList.add("hidden"); status("মেইল মুছে ফেলা হয়েছে"); loadInbox();
  } catch (e) { status("মোছা যায়নি: " + e.message); }
};
$("copyBtn").onclick = async () => {
  try { await navigator.clipboard.writeText($("address").value); status("ঠিকানা কপি হয়েছে ✅"); }
  catch (e) { $("address").select(); document.execCommand("copy"); status("ঠিকানা কপি হয়েছে ✅"); }
};
$("refreshBtn").onclick = loadInbox;
$("newBtn").onclick = async () => {
  try {
    if (mode === "own") await setOwnAddress();
    else await mailtmCreate();
    $("viewer").classList.add("hidden");
    loadInbox();
  } catch (e) { status(e.message); }
};
$("customBtn").onclick = async () => {
  const u = $("customUser").value.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(u)) { status("নামে শুধু ইংরেজি অক্ষর, সংখ্যা, ডট, হাইফেন চলবে, কমপক্ষে ৩ অক্ষর"); return; }
  try {
    if (mode === "own") await setOwnAddress(u);
    else await mailtmCreate(u);
    loadInbox();
  } catch (e) { status("এই নামে বানানো যায়নি: " + e.message); }
};
$("deleteAccountBtn").onclick = async () => {
  if (!confirm("এই ঠিকানা আর সব মেইল মুছে যাবে। নিশ্চিত?")) return;
  try {
    if (mode === "own" && address) {
      await workerApi("/api/messages?address=" + encodeURIComponent(address), { method: "DELETE" });
    } else if (mailtm) {
      await mailtmApi("/accounts/" + mailtm.id, { method: "DELETE" });
    }
  } catch (e) {}
  localStorage.removeItem("tm_address");
  localStorage.removeItem("tm_account");
  address = null; mailtm = null; token = null;
  try {
    if (mode === "own") await setOwnAddress();
    else await mailtmCreate();
    loadInbox();
  } catch (e) { status(e.message); }
};

(async function init() {
  try {
    if (mode === "own") {
      try {
        const j = await workerApi("/api/domains");
        if (Array.isArray(j.domains) && j.domains.length) OWN_DOMAINS = j.domains;
      } catch (e) {}
      showDomainOptions();
      const storedDomain = address ? address.split("@")[1] : null;
      if (address && OWN_DOMAINS.includes(storedDomain)) {
        $("address").value = address;
        $("domainLabel").textContent = "@" + storedDomain;
        const sel = $("domainSelect"); if (sel) sel.value = storedDomain;
        status("আগের ঠিকানাটাই ফিরিয়ে আনা হয়েছে");
        // Register pre-registry addresses so they are never reissued.
        workerApi("/api/claim", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username: address.split("@")[0], domain: storedDomain }),
        }).catch(() => {});
      } else {
        await setOwnAddress();
      }
    } else if (mailtm && mailtm.address && mailtm.password) {
      try { await mailtmLogin(); status("আগের ঠিকানাটাই ফিরিয়ে আনা হয়েছে"); }
      catch (e) { await mailtmCreate(); }
    } else {
      await mailtmCreate();
    }
    loadInbox();
    timer = setInterval(loadInbox, 10000);
  } catch (e) {
    $("address").value = "তৈরি করা যায়নি";
    status(e.message + " — পেজ রিফ্রেশ করে আবার চেষ্টা করো");
  }
})();
