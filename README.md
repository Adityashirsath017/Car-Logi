# Guest Car Logistics (public link version)

Guest pickup/drop car logistics board. Public link hai — jo bhi link kholega
wo trips dekh aur add kar sakta hai, aur **saara data ek hi shared Postgres
database me permanent save hota hai. Kuch delete nahi hota** — galat trip ko
Cancelled mark karo, wo history me rehti hai. App me delete button bhi nahi
hai aur delete API bhi nahi hai.

Features:
- Date navigation (pichla/agla din, Aaj, date picker), trips time ke hisaab se
- "Trip add karo" → 2 tab: **Text se add karo** (rough Hindi/Hinglish list
  paste karo, NLP parser khud trips bana deta hai) aur **Form bharo**
- Driver/car availability: unassigned trip par free driver/car ke chips,
  2 ghante ke andar dusri trip wala driver/car busy dikhta hai, tap = assign
- Status: Not assigned / Assigned / Done / Cancelled, Edit, Done + undo
- Pehli baar khaali database par 4 purani trips seed ho jati hain
  (Magraj ji, Pushpak ji, Gaurav + 4, Shripal). Seed sirf tab hota hai jab
  table bilkul khaali ho — existing data kabhi overwrite/delete nahi hota.

## Deploy (Vercel + Neon Postgres) — exact steps

1. Is folder ko GitHub repo me push karo (ya Vercel CLI se isi folder se deploy karo).
2. [vercel.com](https://vercel.com) par login karke **Add New → Project** se
   repo import karo. Framework preset: **Other**. Koi build command nahi chahiye.
3. Project banne ke baad Vercel dashboard me **Storage / Marketplace** tab kholo
   → **Neon Postgres** add karo (free plan chalega) → apne project se connect karo.
   Vercel khud `DATABASE_URL` environment variable set kar dega.
   - Agar Neon alag se banaya hai to uska connection string copy karke
     **Settings → Environment Variables** me `DATABASE_URL` naam se add karo
     (Production + Preview + Development, teeno par).
4. **Deployments → Redeploy** karo taaki naya env var lag jaye.
5. Deploy hone par jo public link mile (`https://<project>.vercel.app`) wahi
   sabko bhejo. Pehli baar khulte hi table ban jayegi aur 4 seed trips aa jayengi.

Env vars: sirf ek — `DATABASE_URL` (Postgres connection string, Neon se milta hai).

Dhyaan do: `DATABASE_URL` set hote hi app hamesha Postgres use karta hai.
Local JSON file store sirf tab chalta hai jab `DATABASE_URL` set NA ho
(sirf apne computer par testing ke liye).

## Local chalana (testing)

```bash
cd guest-car-logistics-web
npm install
npm start          # http://localhost:3000
npm test           # parser + availability + API tests
```

Local par `DATABASE_URL` na ho to data `data/trips.json` me save hota hai.

## Structure

```
api/trips.js        Vercel serverless API (GET list, POST add, PUT/PATCH update; DELETE nahi hai)
lib/db.js           Postgres (DATABASE_URL) + local JSON fallback + seed
public/index.html   Mobile-first Hinglish UI
public/parser.js    Rough Hindi/Hinglish list parser (browser + Node)
public/logic.js     Driver/car free-busy logic (2-ghante window)
server.js           Local dev server (Vercel par zaroorat nahi)
test/               Parser, logic aur API tests
```
