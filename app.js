const API = "https://api.mail.tm";
const $ = id => document.getElementById(id);
let account = JSON.parse(localStorage.getItem("tm_account") || "null");
let token = null, domain = null, currentMsgId = null, timer = null;

if (localStorage.getItem("tm_theme") === "dark") document.body.classList.add("dark");
$("themeBtn").onclick = () => {
  document.body.classList.toggle("dark");
  localStorage.setItem("tm_theme", document.body.classList.contains("dark") ? "dark" : "light");
};

function status(t) { $("status").textContent = t; }
function rand(n) { const c = "abcdefghijklmnopqrstuvwxyz0123456789"; let s = ""; const a = new Uint32Array(n); crypto.getRandomValues(a); a.forEach(x => s += c[x % c.length]); return s; }
function esc(s) { const d = document.createElement("div"); d.textContent = s || ""; return d.innerHTML; }

async function api(path, opts = {}) {
  const headers = { "Content-Type": "application/json", "Accept": "application/ld+json", ...(opts.headers || {}) };
  if (token && !opts.noAuth) headers.Authorization = "Bearer " + token;
  let res;
  try { res = await fetch(API + path, { ...opts, headers }); }
  catch (e) { throw new Error("নেটওয়ার্ক সমস্যা, ইন্টারনেট সংযোগ দেখো"); }
  if (res.status === 429) throw new Error("অনেক বেশি অনুরোধ হয়ে গেছে, এক মিনিট অপেক্ষা করে আবার চেষ্টা করো");
  if (res.status === 401) throw new Error("সেশন শেষ হয়ে গেছে, নতুন ঠিকানা বানাও");
  if (!res.ok) {
    let detail = "";
    try { const j = await res.json(); detail = j["hydra:description"] || j.detail || j.message || ""; } catch (e) {}
    throw new Error(detail || ("সমস্যা হয়েছে (" + res.status + ")"));
  }
  if (res.status === 204) return null;
  return res.json();
}

async function getDomain() {
  const j = await api("/domains", { noAuth: true });
  const list = (j["hydra:member"] || []).filter(d => d.isActive && !d.isPrivate);
  if (!list.length) throw new Error("এখন কোনো ডোমেইন পাওয়া যাচ্ছে না, পরে চেষ্টা করো");
  domain = list[0].domain;
  $("domainLabel").textContent = "@" + domain;
  return domain;
}

async function createAccount(username) {
  if (!domain) await getDomain();
  const address = (username || ("user" + rand(10))) + "@" + domain;
  const password = rand(20);
  status("ঠিকানা তৈরি হচ্ছে...");
  const acc = await api("/accounts", { method: "POST", noAuth: true, body: JSON.stringify({ address, password }) });
  account = { id: acc.id, address, password };
  localStorage.setItem("tm_account", JSON.stringify(account));
  await login();
  status("নতুন ঠিকানা তৈরি হয়েছে ✅");
}

async function login() {
  const j = await api("/token", { method: "POST", noAuth: true, body: JSON.stringify({ address: account.address, password: account.password }) });
  token = j.token;
  $("address").value = account.address;
}

async function loadInbox() {
  if (!token) return;
  try {
    const j = await api("/messages");
    const msgs = j["hydra:member"] || [];
    $("count").textContent = msgs.length ? "(" + msgs.length + ")" : "";
    $("inbox").innerHTML = msgs.length ? "" : '<p class="empty">এখনো কোনো মেইল আসেনি। এই ঠিকানায় মেইল পাঠালে এখানে দেখাবে।</p>';
    msgs.forEach(m => {
      const div = document.createElement("div");
      div.className = "msg" + (m.seen ? "" : " unseen");
      div.innerHTML = '<div class="from">' + esc(m.from && (m.from.name || m.from.address)) + '</div>' +
        '<div class="subj">' + esc(m.subject || "(বিষয় নেই)") + '</div>' +
        '<div class="intro">' + esc(m.intro || "") + '</div>' +
        '<div class="intro">' + new Date(m.createdAt).toLocaleString("bn-BD") + '</div>';
      div.onclick = () => openMessage(m.id);
      $("inbox").appendChild(div);
    });
  } catch (e) { status("ইনবক্স লোড হয়নি: " + e.message); }
}

async function openMessage(id) {
  try {
    const m = await api("/messages/" + id);
    currentMsgId = id;
    $("viewer").classList.remove("hidden");
    $("msgSubject").textContent = m.subject || "(বিষয় নেই)";
    $("msgMeta").textContent = "প্রেরক: " + (m.from ? m.from.address : "") + " • " + new Date(m.createdAt).toLocaleString("bn-BD");
    $("msgText").textContent = m.text || "(লেখা নেই, HTML দেখো)";
    const html = Array.isArray(m.html) ? m.html.join("") : (m.html || "");
    $("msgHtml").srcdoc = html;
    $("msgHtml").classList.add("hidden");
    $("msgText").classList.remove("hidden");
    $("viewer").scrollIntoView({ behavior: "smooth" });
    loadInbox();
  } catch (e) { status("মেইল খোলা যায়নি: " + e.message); }
}

$("toggleHtmlBtn").onclick = () => { $("msgHtml").classList.toggle("hidden"); $("msgText").classList.toggle("hidden"); };
$("backBtn").onclick = () => $("viewer").classList.add("hidden");
$("deleteMsgBtn").onclick = async () => {
  if (!currentMsgId) return;
  try { await api("/messages/" + currentMsgId, { method: "DELETE" }); $("viewer").classList.add("hidden"); status("মেইল মুছে ফেলা হয়েছে"); loadInbox(); }
  catch (e) { status("মোছা যায়নি: " + e.message); }
};
$("copyBtn").onclick = async () => {
  try { await navigator.clipboard.writeText($("address").value); status("ঠিকানা কপি হয়েছে ✅"); }
  catch (e) { $("address").select(); document.execCommand("copy"); status("ঠিকানা কপি হয়েছে ✅"); }
};
$("refreshBtn").onclick = loadInbox;
$("newBtn").onclick = async () => { try { await createAccount(); loadInbox(); } catch (e) { status(e.message); } };
$("customBtn").onclick = async () => {
  const u = $("customUser").value.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(u)) { status("নামে শুধু ইংরেজি অক্ষর, সংখ্যা, ডট, হাইফেন চলবে, কমপক্ষে ৩ অক্ষর"); return; }
  try { await createAccount(u); loadInbox(); }
  catch (e) { status("এই নামে বানানো যায়নি, হয়তো নামটা আগেই নেওয়া: " + e.message); }
};
$("deleteAccountBtn").onclick = async () => {
  if (!account || !confirm("এই ঠিকানা আর সব মেইল মুছে যাবে। নিশ্চিত?")) return;
  try { await api("/accounts/" + account.id, { method: "DELETE" }); } catch (e) {}
  localStorage.removeItem("tm_account"); account = null; token = null;
  try { await createAccount(); loadInbox(); } catch (e) { status(e.message); }
};

(async function init() {
  try {
    await getDomain();
    if (account && account.address && account.password) {
      try { await login(); status("আগের ঠিকানাটাই ফিরিয়ে আনা হয়েছে"); }
      catch (e) { await createAccount(); }
    } else {
      await createAccount();
    }
    loadInbox();
    timer = setInterval(loadInbox, 10000);
  } catch (e) {
    $("address").value = "তৈরি করা যায়নি";
    status(e.message + " — পেজ রিফ্রেশ করে আবার চেষ্টা করো");
  }
})();
