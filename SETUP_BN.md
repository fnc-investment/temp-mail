# Temp Mail সেটআপ গাইড — tempmailbd.privatedns.org

ব্যবস্থা: মেইল আসবে ForwardEmail.net-এ (ফ্রি), তারা webhook দিয়ে Cloudflare
Worker-কে পাঠাবে, Worker মেইল Workers KV-তে ৭ দিন রাখবে, আর GitHub Pages-এর
সাইট Worker API থেকে ইনবক্স দেখাবে। খরচ ০ টাকা।

আগে থেকে তৈরি: afraid.org-এ সাবডোমেইন `tempmailbd.privatedns.org`,
Cloudflare অ্যাকাউন্ট (golpobuzzbd24@gmail.com), সাইট
https://fnc-investment.github.io/temp-mail/

## ধাপ ১: Cloudflare Worker বানাও

1. dash.cloudflare.com-এ লগইন করো।
2. বাম মেনু **Workers & Pages** → **Create** → **Create Worker**।
3. নাম দাও `tempmailbd` → **Deploy** (আগে ডিফল্ট কোডেই)।
4. Worker খুলে **Edit code** → সব মুছে এই ফোল্ডারের `worker.js`-এর পুরো
   কোড বসাও → **Deploy**।
5. Worker-এর URL নোট করো, যেমন `https://tempmailbd.<account>.workers.dev`।
   ব্রাউজারে খুললে `{"ok":true,...}` দেখাবে।

## ধাপ ২: KV namespace + binding

1. **Workers & Pages** → **KV** → **Create a namespace**, নাম `MAIL_KV`।
2. Worker পেজে **Settings** → **Bindings** → **Add** → **KV namespace**:
   - Variable name: `MAIL_KV`
   - KV namespace: সদ্য বানানোটা
3. **Deploy** করে সেভ করো।

## ধাপ ৩: Webhook secret

1. নিজে একটা লম্বা গোপন শব্দ বানাও, যেমন ৩০ অক্ষরের এলোমেলো লেখা।
   এটা চ্যাটে পাঠিও না।
2. Worker **Settings** → **Variables and Secrets** → **Add** →
   Type: **Secret**, Name: `WEBHOOK_SECRET`, Value: ওই গোপন শব্দ।
3. **Deploy**।

## ধাপ ৪: ForwardEmail অ্যাকাউন্ট ও ডোমেইন

1. forwardemail.net-এ **Register** করো (Gmail দিয়ে, পাসওয়ার্ড নিজে বসাও)।
2. **My Account → Domains → Add Domain**: `tempmailbd.privatedns.org`।
3. Free plan বেছে নাও। তারা একটা verification TXT দেবে:
   `forward-email-site-verification=<কোড>` — ধাপ ৫-এ বসাতে হবে।

## ধাপ ৫: afraid.org-এ DNS রেকর্ড

freedns.afraid.org-এ লগইন → **Subdomains**। প্রতিটা রেকর্ডের জন্য
**Add a subdomain**-এ Type বেছে, Subdomain ঘরে `tempmailbd`,
Domain `privatedns.org` রেখে Destination বসাও:

| Type | Destination | মন্তব্য |
|---|---|---|
| MX (priority 10) | `mx1.forwardemail.net` | মেইল আসার পথ |
| MX (priority 20) | `mx2.forwardemail.net` | মেইল আসার পথ |
| TXT | `forward-email=https://tempmailbd.<account>.workers.dev/webhook?key=<SECRET>&attachments=false&raw=false` | সব ঠিকানার মেইল webhook-এ যাবে |
| TXT | `forward-email-site-verification=<কোড>` | ForwardEmail-এর দেওয়া কোড |
| TXT | `v=spf1 a mx include:spf.forwardemail.net -all` | SPF |

নোট:
- আগের placeholder A রেকর্ড `127.0.0.1` মুছে দাও বা সাইটের দিকে ঘোরাও,
  না হলে ওয়েব ঠিকানা হিসেবে ওটা বিভ্রান্তি তৈরি করবে। মেইলের জন্য A লাগে না।
- ফ্রি প্ল্যানে webhook URL TXT রেকর্ডে সবার চোখে দেখা যায়, secret-সহ।
  লুকাতে চাইলে forwardemail.net/encrypt দিয়ে পুরো
  `forward-email=...` লেখাটা encrypt করে সেই encrypted মানটা TXT-তে বসাও।
- TXT এক লাইনে ২৫৫ অক্ষরের বেশি হলে ভাগ করে একাধিক TXT রেকর্ড দাও,
  প্রতিটা `forward-email=` দিয়ে শুরু।
- DNS ছড়াতে কিছু মিনিট থেকে কয়েক ঘণ্টা লাগতে পারে।

## ধাপ ৬: সাইটে Worker URL বসাও

1. `app.js`-এর প্রথম লাইনে `WORKER_URL`-এ Worker-এর URL বসাও
   (শেষে `/` ছাড়া)।
2. GitHub repo `fnc-investment/temp-mail`-এ আপডেটেড `app.js` আর
   `index.html` আপলোড করো।
3. সাইট খুলে দেখো ঠিকানা তৈরি হচ্ছে `@tempmailbd.privatedns.org` দিয়ে।

## ধাপ ৭: টেস্ট

1. সাইটের ঠিকানায় নিজের Gmail থেকে একটা মেইল পাঠাও।
2. ১০-৩০ সেকেন্ডের মধ্যে ইনবক্সে আসার কথা (সাইট নিজে রিফ্রেশ হয়)।
3. না এলে দেখো: ForwardEmail-এ ডোমেইন verified কিনা, DNS রেকর্ড ঠিক
   আছে কিনা, Worker-এর **Logs**-এ webhook এসেছে কিনা, secret মিলেছে কিনা।

## সীমাবদ্ধতা, সত্যি করে

- শুধু মেইল পাওয়া যাবে, পাঠানো যাবে না।
- মেইল ৭ দিন পর নিজে মুছে যাবে, প্রতি ঠিকানায় সর্বোচ্চ ৫০টা।
- Attachment-এর ফাইল রাখা হয় না, শুধু নাম/আকার দেখায়
  (`attachments=false` দেওয়া আছে)।
- ঠিকানা জানলেই যে কেউ সেই ইনবক্স পড়তে পারবে, temp mail-এর স্বভাবই এমন।
  গুরুত্বপূর্ণ অ্যাকাউন্টে ব্যবহার করা যাবে না।
- privatedns.org-এর মালিক চাইলে সাবডোমেইন তুলে নিতে পারে; স্থায়ী হলে
  নিজের ডোমেইন কিনে একই ব্যবস্থা সেখানে বসানো যাবে, শুধু
  `worker.js` আর `app.js`-এ DOMAIN বদলালেই হবে।
- EU.org-এর আবেদন অনুমোদন পেলে `tempmailbd.eu.org` দিয়েও একইভাবে চলবে।
