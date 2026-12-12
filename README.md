# Guest Car Logistics (public link version)

Guest pickup/drop car logistics board. Public link hai — jo bhi link kholega
wo trips dekh aur add kar sakta hai, aur **saara data ek hi shared Vercel
Blob storage me permanent save hota hai. Kuch delete nahi hota** — galat trip
ko Cancelled mark karo, wo history me rehti hai. App me delete button bhi
nahi hai aur delete API bhi nahi hai. Har trip apni alag private blob hai
(`trips/<id>.json`), isliye do log ek saath add karein to bhi koi record
overwrite nahi hota.

Features:
- Header me **live ghadi** (har second), **agli trip countdown**
  ("Agli trip: Pushpak ji, 9:00 PM, 42 min me") aur notification bell.
  List har 30 second me khud refresh hoti hai, dusro ki add ki trips
  bina reload dikhti hain, hamesha time ke hisaab se sorted.
- **Urgent alert:** jis trip me 15 minute ya kam bache hon (ya time
  nikal gaya ho aur complete na ho) wo card **laal (red)** dikhta hai,
  upar URGENT banner aata hai aur notification permission ho to phone
  par notification bhi jata hai (har trip ke liye ek baar).
- Date navigation (pichla/agla din, Aaj, date picker), trips time ke hisaab se.
  List ke upar **Trips / Complete / Cancelled tab** hain, count badge ke
  saath (selected date ke hisaab se). Complete karte hi trip Complete
  tab me chali jati hai; galti ho to waha se "Wapas Trips me lao" hai.
- "Trip add karo" → 2 tab: **Text se add karo** aur **Form bharo**.
  Text parser simple boli bhi samajhta hai ("Rakesh jain ko Panvel
  station se 12.15 pm pickup karna hai, number ..., driver Mahendra ...,
  car MH47 BY 8541 Desire") aur label wala format bhi ("Guest no - ...",
  "MAHENDRA - 8369253742", "Car no. :- ..."). Ek trip ho to form bhara
  hua khulta hai, check karke khud Save karna hota hai. Kai guest hon
  to preview list dikhti hai, "Sab save karo" dabane par hi save hota hai.
- **Duplicate copy save nahi hoti:** duplicate sirf phone number se
  decide hota hai. Jo number kisi non-cancelled trip par pehle se hai,
  wo dobara save nahi hoga — date/time/route chahe alag ho. Alag guest
  (alag number) same date/time/train/route, hatta ki same car me bhi
  hamesha chalega. Edit me number badal kar dusri trip wala number
  lagaya to update reject ho jata hai; apna number rakhna chalta hai.
  Number sirf cancelled trip par ho to dobara booking ho sakti hai.
- Driver/car availability chips: free, **shared** (usi time par ek aur
  guest hai, ek car me 2-3 guest chal sakte hain) aur busy — teeno par
  tap karke assign ho jata hai, assign kabhi roka nahi jata.
- Status rang ke saath: Not assigned (amber) / Assigned (neela) /
  **Gadi nikli** (sky) / **Pickup ho gaya** (baingani) / Complete
  (hara) / Cancelled (grey). Card par ek-tap aage badhne ka button hai,
  tap karte hi rang turant badalta hai. Driver naam, driver contact
  number (tap-to-call) aur car number card par saaf dikhte hain.
- Pehli baar khaali storage par 4 purani trips seed ho jati hain
  (Magraj ji, Pushpak ji, Gaurav + 4, Shripal). Seed sirf tab hota hai jab
  ek bhi trip record na ho — existing data kabhi overwrite/delete nahi hota.

## Deploy (Vercel + Blob storage) — exact steps

Storage pehle se bana hua hai: private Blob store **`guest-car-logistics-data`**
Vercel project se connected hai, isliye `BLOB_READ_WRITE_TOKEN` env var
Vercel khud set kar deta hai. Kuch manually set nahi karna.

1. Is folder ko GitHub repo me push karo (ya Vercel CLI se isi folder se deploy karo).
2. [vercel.com](https://vercel.com) par login karke **Add New → Project** se
   repo import karo. Framework preset: **Other**. Koi build command nahi chahiye.
3. Project ke **Storage** tab me dekho ki Blob store `guest-car-logistics-data`
   connected hai. Connected hote hi `BLOB_READ_WRITE_TOKEN` env var apne aap
   aa jata hai — token kahin copy/paste mat karo.
4. **Deployments → Redeploy** karo taaki env var lag jaye.
5. Deploy hone par jo public link mile (`https://<project>.vercel.app`) wahi
   sabko bhejo. Pehli baar khulte hi 4 seed trips aa jayengi.

Backend is order me chuna jata hai (`lib/db.js`):

1. `BLOB_READ_WRITE_TOKEN` set hai → **Vercel Blob** (production, yahi chalega).
2. Warna `DATABASE_URL` set hai → Neon Postgres (optional alternative,
   pehle wala rasta; Blob connected ho to iski zaroorat nahi).
3. Warna local JSON file store — sirf apne computer par testing ke liye.
   Production env vars me se koi bhi set ho to file store kabhi nahi chalta.

## Speed + loading feedback

- Blob trips parallel padhi jati hain (ek-ek karke nahi) aur server par
  trip list ka 8-second in-memory cache hai. Har save/update cache ko
  turant update karta hai, isliye save ke turant baad duplicate number
  pakda jata hai aur list me nayi trip turant dikhti hai. Cache
  per-instance hai: dusre instance ka write zyada se zyada 8 second
  baad fresh read par dikhega.
- UI me top progress bar, save button par spinner + "Save ho raha
  hai…" (button disable, baar-baar click nahi chalega), optimistic
  card, "Save ho gaya ✓" toast, fail par retry wala toast, aur pehli
  load par skeleton. Silent auto-refresh (30s) bar nahi dikhata aur
  save ke beech skip ho jata hai.

## Upcoming bookings PDF

- List ke upar **"📄 Upcoming bookings PDF"** button hai. Dabate hi
  `guest-bookings-YYYY-MM-DD.pdf` download hota hai: saari dates ki
  bachi hui active bookings (Assign nahi / Assigned / Gadi nikli /
  Pickup ho gaya), date ke hisaab se group, time ke hisaab se sorted.
  Done/Cancelled aur purani date wali nahi aati; aaj ki trip ka time
  nikal gaya ho par complete na hui ho to "(time ho gaya)" mark ke
  saath aati hai.
- Har booking saaf labelled block me hai: naam (bada), Mobile,
  Date/Time, Pickup, Drop, Pax, Train, Driver, Driver Mobile, Car,
  Status. Khaali field par "-" ya "assign nahi" dikhta hai.
- Har block ke neeche print par haath se likhne ke liye **Car No** aur
  **Driver Name / Driver Mobile** ki khaali lines hain; system me
  assign hai to value pehle se print hoti hai.
- PDF phone par hi banta hai (`public/pdf.js`, koi CDN/library nahi),
  isliye page load slow nahi hota aur export ke liye alag fetch bhi
  nahi lagta (saari trips pehle se load hoti hain).

## Driver master list + WhatsApp share

- **Drivers tab** me driver/car ki master list hai: naam, mobile,
  dusra number, car. Owner ki 7 driver wali fleet list pehli baar
  khaali list par seed hoti hai; uske baad edits hi chalte hain,
  seed dobara nahi hota. Naya driver add, edit, band (inactive) /
  chalu (active) sab wahi se hota hai. Driver delete nahi hota;
  inactive driver assign list me nahi aata, record safe rehta hai.
  Duplicate number (contact ya dusra number) save nahi hota.
- Trip card aur form dono par driver **ek tap me select** hota hai:
  chip/dropdown me "Naam · Car · Number" aur availability
  (free/shared/busy) dikhta hai, tap karte hi naam + number + car
  teeno save ho jate hain. Shared/busy par bhi assign roka nahi
  jata. Haath se naya driver/car likhna bhi hamesha chalega.
- Text se parse hua driver master list me ho to khaali number/car
  wahi se bhar jata hai; text me likhi detail overwrite nahi hoti.
- Har card par **"💬 Driver ko bhejo"** aur **"💬 Customer ko
  bhejo"** button hain: WhatsApp seedha khulta hai, message bhara
  hua (driver ko guest ki detail, customer ko driver/car ki
  detail). Saath me chhota **📋 copy** button bhi hai. Driver
  assign na ho ya number sahi na ho to redirect ki jagah Hinglish
  toast me wajah dikhti hai.

## Local chalana (testing)

```bash
cd guest-car-logistics-web
npm install
npm start          # http://localhost:3000
npm test           # parser + logic + PDF + blob + drivers + API tests
```

Local par `BLOB_READ_WRITE_TOKEN` aur `DATABASE_URL` dono na hon to data
`data/trips.json` me save hota hai.

## Structure

```
api/trips.js        Vercel serverless API (GET list, POST add, PUT/PATCH update; DELETE nahi hai)
api/drivers.js      Driver master list API (GET/POST/PUT/PATCH; DELETE nahi hai, active=false se band)
lib/db.js           Vercel Blob (BLOB_READ_WRITE_TOKEN) / Postgres (DATABASE_URL) / local JSON fallback + seed
public/index.html   Mobile-first Hinglish UI
public/parser.js    Rough Hindi/Hinglish list parser (browser + Node)
public/logic.js     Driver/car free-busy logic (2-ghante window)
public/pdf.js       Upcoming bookings PDF export (browser + Node, koi library nahi)
server.js           Local dev server (Vercel par zaroorat nahi)
test/               Parser, logic aur API tests
```
