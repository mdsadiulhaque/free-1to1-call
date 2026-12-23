# 📹 ফ্রি 1-to-1 অডিও/ভিডিও কল (Free 1-to-1 Call MVP)

একদম ফ্রিতে চালানো যায় এমন 1-to-1 অডিও/ভিডিও কল সার্ভিস। Host একটা random call link তৈরি করে শেয়ার করে, guest কোনো account ছাড়াই browser থেকে যোগ দেয়। Room-এ সর্বোচ্চ **2 জন**।

**Stack:** Next.js + TypeScript · WebRTC (peer-to-peer media) · Supabase Free (Auth + Realtime signaling) · Cloudflare STUN/TURN (optional) · GitHub → Vercel deploy

## কী কী আছে (v1)

- 🎥 1-to-1 ভিডিও কল + 🎙️ অডিও, mic/camera on-off
- 🖥️ Screen share, 💬 text chat (WebRTC data channel)
- 🎧 Audio-only / low-bandwidth mode (video পাঠানো পুরোপুরি বন্ধ হয়ে যায়)
- 🔗 Random, unguessable call link — মেয়াদ 2 ঘণ্টা, তারপর expired
- 👥 Room hard-cap 2 জন — তৃতীয় জন "Room পূর্ণ" message পাবে
- 🔄 Connection ছিন্ন হলে ICE restart দিয়ে reconnect-এর চেষ্টা
- 🚫 Camera/mic permission না দিলেও audio-only বা listen-only হিসেবে যোগ দেওয়া যায়
- 📱 Mobile-responsive (Android Chrome-এ ব্যবহারযোগ্য layout)

**v1-এ নেই:** group call, recording, payment, phone dial-in, native mobile app।

## দুটি mode

| Mode | কখন | কী চলবে |
|---|---|---|
| **ডেমো মোড** | কোনো env var নেই | একই browser-এর দুটি tab-এর মধ্যে আসল WebRTC কল (BroadcastChannel signaling)। Login লাগে না, পেজে "ডেমো মোড" notice দেখাবে। |
| **Production mode** | Supabase env var বসানো | আলাদা device/network-এ আসল কল। Host-কে email magic-link দিয়ে login করতে হয়, guest login ছাড়াই যোগ দেয়। |

---

## 1) Local-এ চালানো (ডেমো মোড, কোনো account লাগবে না)

```bash
npm install
npm run dev
```

তারপর browser-এ `http://localhost:3000` খোলো:

1. **কল তৈরি করো** → নাম দিয়ে **কল শুরু করো** (camera/mic permission দাও)।
2. **Call link কপি করো** বাটনে link কপি করো।
3. একই browser-এ **আরেকটি tab** (বা আরেকটি window) খুলে link-টা paste করে যাও, অন্য নাম দিয়ে **কলে যোগ দাও**।
4. দুই tab-এর মধ্যে ভিডিও/অডিও/chat/screen share পরীক্ষা করো।

> ⚠️ একই computer-এর দুটি tab-এ mic থেকে feedback/echo হতে পারে। পরীক্ষার সময় এক tab-এর mic বন্ধ রাখো বা headphone ব্যবহার করো।

Production build পরীক্ষা:

```bash
npm run build
npm run start
```

## 2) আসল দুই device-এ কল (ফ্রি Supabase setup)

1. [supabase.com](https://supabase.com)-এ ফ্রি account খুলে একটা নতুন project তৈরি করো (নিজের account নিজে খুলবে — password/card কারো সঙ্গে শেয়ার কোরো না)।
2. Supabase dashboard → **SQL Editor** → এই repo-র `supabase/schema.sql` ফাইলের পুরো content paste করে **Run** করো।
3. Dashboard → **Authentication → URL Configuration**: Site URL-এ তোমার site-এর ঠিকানা বসাও (local পরীক্ষার জন্য `http://localhost:3000`, deploy-এর পর Vercel-এর URL)। Redirect URLs-এও একই ঠিকানা যোগ করো — নইলে magic login link কাজ করবে না।
4. Dashboard → **Settings → API** থেকে **Project URL** আর **anon public key** কপি করো।
5. Project folder-এ `.env.example` কপি করে `.env.local` বানাও এবং বসাও:

   ```bash
   NEXT_PUBLIC_SUPABASE_URL=https://<your-project>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-public-key>
   ```

6. `npm run dev` আবার চালাও। এখন ডেমো notice থাকবে না; host-কে email magic-link দিয়ে login করে কল তৈরি করতে হবে, guest link দিয়ে login ছাড়াই যোগ দেবে — আলাদা phone/computer/network থেকেও।

**Free tier সীমা (মাথায় রাখো):** Supabase Free-তে Realtime-এ একসঙ্গে প্রায় 200 connection ও মাসে 2M message পাওয়া যায় — signaling-এর জন্য যথেষ্ট। তবে free project প্রায় এক সপ্তাহ নিষ্ক্রিয় থাকলে pause হয়ে যেতে পারে; dashboard থেকে আবার চালু (restore) করতে হয়।

## 3) Cloudflare TURN (optional, কিন্তু mobile network-এর জন্য গুরুত্বপূর্ণ)

কিছু mobile/corporate network-এ সরাসরি peer-to-peer connection আটকে যায় (NAT/firewall)। তখন TURN relay লাগে। TURN ছাড়াও app চলবে (শুধু free public STUN দিয়ে), কিন্তু কিছু user-এর কল connect নাও হতে পারে।

1. Cloudflare dashboard → **Realtime → TURN Server** → একটা TURN key তৈরি করো।
2. **Key ID** আর **API token** নিয়ে server-side env var হিসেবে বসাও (`.env.local` বা Vercel-এ):

   ```bash
   CLOUDFLARE_TURN_KEY_ID=<key-id>
   CLOUDFLARE_TURN_API_TOKEN=<api-token>
   ```

3. App-এর `/api/turn-credentials` route এই token দিয়ে short-lived (1 ঘণ্টা) TURN credential বানিয়ে browser-কে দেয়। Token কখনো browser-এ বা GitHub-এ যায় না। এই দুটি variable-এ **কখনো `NEXT_PUBLIC_` prefix দেবে না**।

> ⚠️ **খরচের সতর্কতা:** Cloudflare TURN-এ মাসে প্রথম 1,000 GB egress ফ্রি, তারপর প্রতি GB-তে চার্জ হয়। Account setup-এর সময় payment method চায় কি না আগে যাচাই করো, আর Cloudflare dashboard-এ **usage alert** বসিয়ে রাখো — নইলে "একদম ফ্রি" থাকবে না। Video bitrate app-এ এমনিতেই সীমিত (~600 kbps) রাখা আছে যাতে relay bandwidth কম লাগে।

## 4) GitHub-এ তোলা

```bash
git init            # (এই folder-এ আগে থেকে করা থাকলে লাগবে না)
git add .
git commit -m "Free 1-to-1 call MVP"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

`.gitignore`-এ `.env.local` বাদ দেওয়া আছে — **আসল secret কখনো commit কোরো না**। Commit-এর আগে `git status` দিয়ে দেখে নাও `.env.local` যেন তালিকায় না থাকে।

## 5) Vercel-এ deploy

1. [vercel.com](https://vercel.com)-এ নিজের account দিয়ে login করে **Add New → Project** → GitHub repo-টা import করো। Framework হিসেবে Next.js নিজে থেকেই ধরা পড়বে; build command বদলানোর দরকার নেই।
2. **Environment Variables**-এ বসাও (repo-তে নয়):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `CLOUDFLARE_TURN_KEY_ID` (যদি TURN ব্যবহার করো)
   - `CLOUDFLARE_TURN_API_TOKEN` (যদি TURN ব্যবহার করো)
3. Deploy করো। এরপর `main` branch-এ push করলেই auto-deploy হবে।
4. Deploy-এর URL-টা Supabase-এর **Authentication → URL Configuration**-এ Site URL ও Redirect URL হিসেবে যোগ করো (ধাপ 2.3), নইলে magic link login ভাঙবে।

> ⚠️ **Vercel Hobby (free) plan শুধু personal / non-commercial ব্যবহারের জন্য।** সার্ভিস থেকে টাকা আয়, payment বা বিজ্ঞাপন শুরু করলে Hobby plan-এ রাখা যাবে না। তখন দুটি পথ:
>
> - Vercel Pro নেওয়া (খরচ আছে), অথবা
> - একই GitHub repo **Cloudflare Pages**-এ deploy করা — free plan-এ commercial use-এর নিষেধাজ্ঞা নেই। Next.js app Cloudflare-এ চালাতে তাদের Next.js adapter (`@opennextjs/cloudflare`) লাগতে পারে; TURN credential API route-টা সেখানে Workers function হিসেবে চলবে।

## Acceptance test checklist

- [ ] **ডেমো দুই tab:** env var ছাড়া `npm run dev`, দুটি tab-এ কল connect হয়, ভিডিও/অডিও/chat/screen share চলে
- [ ] **দুই device (Supabase সহ):** computer + phone (আলাদা network, যেমন phone-এ mobile data) — কল connect হয়
- [ ] **Mobile data:** phone-এর Wi-Fi বন্ধ করে শুধু mobile data-তে কল; connect না হলে TURN configure করা আছে কি না দেখো
- [ ] **Permission denial:** camera/mic permission "Block" করে যোগ দাও — audio-only/listen-only হিসেবে ঢোকা যায়, app crash করে না
- [ ] **Room full:** তৃতীয় tab/device থেকে একই link-এ ঢোকার চেষ্টা — "Room পূর্ণ হয়ে গেছে" দেখায়
- [ ] **Expired link:** link-এর `exp` মান অতীতের timestamp করে খোলো — "মেয়াদ শেষ" দেখায়
- [ ] **Reconnect:** কলের মাঝে এক পক্ষের Wi-Fi কয়েক সেকেন্ড বন্ধ করে চালু করো — সংযোগ ফিরে আসে বা পরিষ্কার status দেখায়
- [ ] **Audio-only mode:** চালু করলে অন্য পক্ষ ভিডিও দেখে না, অডিও চলতে থাকে
- [ ] **কল শেষ:** এক পক্ষ "কল শেষ" দিলে অন্য পক্ষ "অন্য জন বেরিয়ে গেছে" দেখে এবং একই link-এ নতুন কেউ যোগ দিতে পারে

## জানা সীমাবদ্ধতা (সৎভাবে)

- **2-person cap** Realtime Presence দিয়ে enforce করা হয়। দুজন ঠিক একই মুহূর্তে তৃতীয় হিসেবে ঢুকলে race হতে পারে; কঠোর guarantee চাইলে `supabase/schema.sql`-এর comment অনুযায়ী server-side/DB-lock ভিত্তিক join লাগবে। প্রতিষ্ঠিত কলের দুই পক্ষ তৃতীয় জনের signal ignore করে, তাই চলমান কলে তৃতীয় জন ঢুকতে পারে না।
- **Signaling channel public** (unguessable room id-ই access control)। Link যার কাছে আছে, সে room-এ ঢোকার চেষ্টা করতে পারে (2 জন পূর্ণ থাকলে পারবে না)। Link শেয়ার করার সময় সতর্ক থাকো; মেয়াদ 2 ঘণ্টা।
- **TURN ছাড়া** কিছু NAT/firewall-এর পেছনের user connect নাও হতে পারে।
- **Supabase free project** নিষ্ক্রিয়তায় pause হতে পারে; **Vercel Hobby** non-commercial only (উপরে দেখো)।
- Chat history সংরক্ষিত হয় না — কল শেষ হলে chat মুছে যায়। Recording নেই।
- Screen share সব mobile browser-এ সমর্থিত নয় (সাধারণত desktop Chrome/Edge-এ ভালো চলে)।

## Project structure

```
app/
  page.tsx                        # হোম: কল তৈরি / link দিয়ে যোগ
  room/[id]/page.tsx              # কল স্ক্রিন route
  api/turn-credentials/route.ts   # server-side TURN credential (secret এখানেই থাকে)
components/CallRoom.tsx           # WebRTC কল UI + logic
lib/signaling.ts                  # Supabase / ডেমো BroadcastChannel transport
lib/supabase.ts                   # Supabase client (env থাকলেই)
lib/room.ts                       # random room id, link parse
supabase/schema.sql               # tables + RLS (Supabase SQL Editor-এ চালাও)
.env.example                      # env var-এর তালিকা (আসল secret নয়)
```
