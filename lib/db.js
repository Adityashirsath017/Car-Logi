/*
 * Data layer. Backend chuna jata hai is order me:
 * 1. DATABASE_URL set hai -> Neon Postgres (@neondatabase/serverless).
 *    Ye production backend hai. BLOB_READ_WRITE_TOKEN bhi set ho tab
 *    bhi Postgres hi chalega (purana Blob store free quota khatm hone
 *    par suspend ho gaya tha, isliye migration).
 * 2. Warna BLOB_READ_WRITE_TOKEN set hai -> Vercel Blob (private store
 *    "guest-car-logistics-data", legacy/fallback). Har trip apni
 *    private blob hai: trips/<id>.json.
 * 3. Warna local JSON file store, SIRF apne computer par testing ke liye.
 *    Production env vars me se koi bhi set ho to file store kabhi nahi chalta.
 * Trip seed production backends (Postgres/Blob) par BAND hai: fresh
 * database zero trips se shuru hota hai, purani seed trips wapas nahi
 * aati. Seed trips sirf local JSON fallback me aati hain (testing).
 * Driver fleet seed-if-empty dono production backends par chalta hai.
 * Records permanent hain: yahan jaan-boojh kar koi delete function nahi hai.
 * Duplicate copy bhi save nahi hoti: duplicate sirf normalized phone
 * number se decide hota hai. Wahi number kisi non-cancelled trip par
 * pehle se ho to nayi entry skipped report hoti hai, chahe date/time
 * kuch bhi ho (rules public/logic.js me hain, client aur server dono
 * wahi use karte hain). Status canonical values: not_assigned, assigned,
 * en_route, picked_up, done, cancelled; purane display values
 * ('Not assigned' aadi) padhte/likhte time canonical ho jate hain.
 *
 * Driver master list bhi wahi backend family me rehti hai (Blob me
 * drivers/<id>.json, Postgres me drivers table, local JSON me drivers
 * array), taaki public link par sabko ek hi list dikhe. Owner ki di
 * hui 8 driver/car wali fleet list sirf tab seed hoti hai jab driver
 * list bilkul khaali ho; owner ke edits kabhi overwrite nahi hote.
 * Driver bhi delete nahi hota: active=false karne se wo assign list
 * se hat jata hai, record management list me rehta hai.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const TripLogic = require('../public/logic');

const FIELDS = ['guest_name', 'contact', 'adults', 'children', 'pickup',
  'drop_location', 'date', 'time', 'train_time', 'driver',
  'driver_contact', 'car',
  'status', 'notes'];

const SEED_TRIPS = [
  { guest_name: 'Magraj ji', contact: '9974963365', adults: 1, children: 0,
    pickup: 'Resort', drop_location: 'Panvel', date: '2026-12-12',
    time: '20:30', train_time: '', driver: '', driver_contact: '', car: '',
    status: 'not_assigned', notes: '' },
  { guest_name: 'Pushpak ji', contact: '+919036255910', adults: 2, children: 2,
    pickup: '', drop_location: 'Lonavala', date: '2026-12-12',
    time: '21:00', train_time: '22:30', driver: '', driver_contact: '', car: '',
    status: 'not_assigned', notes: '' },
  { guest_name: 'Gaurav + 4', contact: '9886157221', adults: 5, children: 0,
    pickup: 'Resort', drop_location: 'Borivali', date: '2026-12-12',
    time: '22:30', train_time: '', driver: '', driver_contact: '', car: '',
    status: 'not_assigned', notes: '' },
  { guest_name: 'Shripal', contact: '+919724032915', adults: 2, children: 0,
    pickup: '', drop_location: 'Lonavala', date: '2026-12-13',
    time: '09:00', train_time: '10:30', driver: '', driver_contact: '', car: '',
    status: 'not_assigned', notes: '' }
];

const DRIVER_FIELDS = ['name', 'contact', 'alt_contact', 'car', 'active'];

/* Owner ki fleet list (12 Dec 2026 ko di gayi). Sirf khaali driver
 * list par seed hoti hai. */
const SEED_DRIVERS = [
  { name: 'Shyam', contact: '9004242744', alt_contact: '', car: '4025 Desire', active: true },
  { name: 'Vishnu', contact: '9702266194', alt_contact: '', car: '1569 Desire', active: true },
  { name: 'Mahendra', contact: '8369253742', alt_contact: '', car: 'MH47 BY 8541 Desire', active: true },
  { name: 'Padmanabh', contact: '8828044401', alt_contact: '', car: '9199 Kia', active: true },
  { name: 'Mishra ji', contact: '9322792271', alt_contact: '9137185453', car: 'MH01 AE 8396 Innova', active: true },
  { name: 'Deepak', contact: '9967413262', alt_contact: '', car: 'MH47 BY 5657 Innova Crysta', active: true },
  { name: 'Prince', contact: '7021003719', alt_contact: '', car: '9042 Tempo', active: true },
  { name: 'Ravi ji', contact: '9326571504', alt_contact: '', car: 'MH48 DC 5320', active: true }
];

function normalizeDriver(input) {
  const src = input || {};
  const d = {
    name: String(src.name == null ? '' : src.name).trim(),
    contact: String(src.contact == null ? '' : src.contact).trim(),
    alt_contact: String(src.alt_contact == null ? '' : src.alt_contact).trim(),
    car: String(src.car == null ? '' : src.car).trim(),
    active: !(src.active === false || src.active === 'false' || src.active === 0)
  };
  return d;
}

function canonicalDriver(row) {
  if (!row) return row;
  return Object.assign({}, row, normalizeDriver(row));
}

function duplicateDriverError(existingDriver) {
  const name = existingDriver && existingDriver.name
    ? ' (' + existingDriver.name + ')' : '';
  const err = new Error(
    'Ye driver number pehle se save hai' + name + ', duplicate save nahi kiya.');
  err.code = 'DUPLICATE_DRIVER_PHONE';
  err.statusCode = 409;
  err.existingId = existingDriver && existingDriver.id != null
    ? existingDriver.id : null;
  err.existingName = existingDriver && existingDriver.name
    ? existingDriver.name : '';
  return err;
}

/* Driver add: number (contact ya alt_contact) kisi maujood driver se
 * mile to duplicate report karo, save mat karo. Trip dedupe jaisa hi
 * raasta, teeno backends ke liye ek. */
async function insertDriverWithDedupe(existingDrivers, driver, insertOne) {
  const incoming = normalizeDriver(driver);
  const conflict = TripLogic.findDriverConflict(
    existingDrivers, incoming.contact, incoming.alt_contact, null);
  if (conflict) {
    return {
      driver: null,
      duplicate: true,
      duplicateCount: 1,
      existingId: conflict.id != null ? conflict.id : null,
      existingName: conflict.name || ''
    };
  }
  const inserted = await insertOne(incoming);
  return { driver: inserted, duplicate: false, duplicateCount: 0 };
}

function assertNoDriverConflictOnUpdate(existingDrivers, current, merged) {
  const conflict = TripLogic.findDriverConflict(
    existingDrivers, merged.contact, merged.alt_contact, current.id);
  if (conflict) throw duplicateDriverError(conflict);
}

function normalize(input) {
  const t = {};
  for (const f of FIELDS) t[f] = input[f] == null ? '' : input[f];
  t.adults = Math.max(0, parseInt(t.adults, 10) || 0) || 1;
  t.children = Math.max(0, parseInt(t.children, 10) || 0);
  for (const f of FIELDS) if (typeof t[f] === 'string') t[f] = t[f].trim();
  /* Status canonical karo (purana display format bhi chalega) aur
   * driver milne par sirf not_assigned -> assigned; en_route /
   * picked_up / done kabhi peeche nahi jata. */
  t.status = TripLogic.statusAfterDriverAssign(t.status, t.driver);
  return t;
}

function canonicalRow(row) {
  if (!row) return row;
  /* Purane records me driver_contact nahi hoga: khaali padho,
   * migration ki zaroorat nahi. */
  return Object.assign({}, row, {
    driver_contact: row.driver_contact || '',
    status: TripLogic.statusKey(row.status)
  });
}

/* Teeno backends ke liye ek hi dedupe raasta: existing trips ke against
 * partition karo, sirf fresh insert karo, duplicates report karo.
 * Bulk (text) add me ek duplicate ki wajah se baaki trips nahi rukti. */
async function insertWithDedupe(existingTrips, trips, insertOne) {
  const incoming = (trips || []).map(normalize);
  const part = TripLogic.partitionDuplicates(existingTrips, incoming);
  /* Fresh trips ek saath (parallel) save hoti hain, ek-ek karke nahi.
   * Promise.all result ka order wahi rakhta hai jo input ka tha. */
  const inserted = await Promise.all(part.fresh.map(trip => insertOne(trip)));
  return {
    trips: inserted,
    duplicates: part.duplicates.map(d => ({
      trip: d.trip, existingId: d.existingId,
      existingName: d.existingName || '', duplicate: true
    })),
    duplicateCount: part.duplicates.length
  };
}

function duplicatePhoneError(existingTrip) {
  const name = existingTrip && existingTrip.guest_name
    ? ' (' + existingTrip.guest_name + ')' : '';
  const err = new Error(
    'Ye number pehle se save hai' + name + ', duplicate save nahi kiya.');
  err.code = 'DUPLICATE_PHONE';
  err.statusCode = 409;
  err.existingId = existingTrip && existingTrip.id != null ? existingTrip.id : null;
  err.existingName = existingTrip && existingTrip.guest_name
    ? existingTrip.guest_name : '';
  return err;
}

/* Update par number ka rule: apna number rakhna ya number na badalna
 * hamesha chalega. Number badal kar kisi dusri non-cancelled trip wala
 * number lagaya to update reject hoga, kuch save nahi hoga. Cancelled
 * trip ko dobara active karne par bhi wahi check lagega. Resulting trip
 * cancelled ho to number block nahi hota (re-booking exception). */
function assertNoPhoneConflictOnUpdate(existingTrips, current, patch, merged) {
  if (TripLogic.statusKey(merged.status) === 'cancelled') return;
  const contactChanged = patch.contact !== undefined &&
    TripLogic.normalizePhone(patch.contact) !==
      TripLogic.normalizePhone(current.contact);
  const reactivating = TripLogic.statusKey(current.status) === 'cancelled';
  if (!contactChanged && !reactivating) return;
  const conflict = TripLogic.findPhoneConflict(
    existingTrips, merged.contact, current.id);
  if (conflict) throw duplicatePhoneError(conflict);
}

/* ---------------- Neon Postgres (production) ----------------
 * DATABASE_URL set hote hi yahi backend chalta hai, Blob token bhi
 * set ho tab bhi. Tables pehle use par khud ban jati hain.
 * Trip seed yahan BAND hai: fresh Neon database zero trips se shuru
 * hoga, purani seed trips wapas nahi aayengi. Driver fleet sirf
 * khaali drivers table par seed hoti hai.
 * Blob jaisa hi 60-second in-memory cache hai (per instance): list
 * cache se, har write cache ko turant update karta hai, isliye save
 * ke turant baad duplicate number pakda jata hai. Dedupe/update ka
 * basis taaza cache ho to wahi, warna fresh SELECT. Dusre instance
 * ka write TTL ke baad fresh read par dikhega.
 */

let sqlClient = null;
function getSql() {
  if (!sqlClient) {
    const { neon } = require('@neondatabase/serverless');
    sqlClient = neon(process.env.DATABASE_URL);
  }
  return sqlClient;
}

const PG_CACHE_TTL_MS = 60000;

function cloneRows(rows) {
  return rows.map(r => Object.assign({}, r));
}

/* sqlFn: () => sql client jiska query(text, params) rows array de
 * (@neondatabase/serverless ka neon() client, ya test me fake). */
function createPgBackend(sqlFn, options) {
  const opts = options || {};
  const cacheTtlMs = opts.cacheTtlMs != null ? opts.cacheTtlMs : PG_CACHE_TTL_MS;
  const nowFn = opts.nowFn || Date.now;
  let ready = null;
  let tripCache = null;   /* { trips, fetchedAt } */
  let driverCache = null; /* { drivers, fetchedAt } */

  async function pgInsert(trip) {
    const sql = sqlFn();
    const t = normalize(trip);
    const rows = await sql.query(
      `INSERT INTO trips (${FIELDS.join(', ')})
       VALUES (${FIELDS.map((_, i) => '$' + (i + 1)).join(', ')})
       RETURNING *`,
      FIELDS.map(f => t[f])
    );
    return canonicalRow(rows[0]);
  }

  async function pgInsertDriver(driver) {
    const sql = sqlFn();
    const d = normalizeDriver(driver);
    const rows = await sql.query(
      `INSERT INTO drivers (${DRIVER_FIELDS.join(', ')})
       VALUES (${DRIVER_FIELDS.map((_, i) => '$' + (i + 1)).join(', ')})
       RETURNING *`,
      DRIVER_FIELDS.map(f => d[f])
    );
    return canonicalDriver(rows[0]);
  }

  /* Seed insert: do instance ek saath seed karein to dusra wala
   * contact unique index par ON CONFLICT se chup-chaap ruk jata hai,
   * duplicate fleet nahi banti. */
  async function pgSeedDriver(driver) {
    const sql = sqlFn();
    const d = normalizeDriver(driver);
    await sql.query(
      `INSERT INTO drivers (${DRIVER_FIELDS.join(', ')})
       VALUES (${DRIVER_FIELDS.map((_, i) => '$' + (i + 1)).join(', ')})
       ON CONFLICT (contact) WHERE contact <> '' DO NOTHING`,
      DRIVER_FIELDS.map(f => d[f])
    );
  }

  function ensurePg() {
    if (!ready) {
      ready = (async () => {
        const sql = sqlFn();
        await sql.query(`CREATE TABLE IF NOT EXISTS trips (
          id SERIAL PRIMARY KEY,
          guest_name TEXT NOT NULL DEFAULT '',
          contact TEXT NOT NULL DEFAULT '',
          adults INTEGER NOT NULL DEFAULT 1,
          children INTEGER NOT NULL DEFAULT 0,
          pickup TEXT NOT NULL DEFAULT '',
          drop_location TEXT NOT NULL DEFAULT '',
          date TEXT NOT NULL DEFAULT '',
          time TEXT NOT NULL DEFAULT '',
          train_time TEXT NOT NULL DEFAULT '',
          driver TEXT NOT NULL DEFAULT '',
          driver_contact TEXT NOT NULL DEFAULT '',
          car TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'not_assigned',
          notes TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )`);
        /* Purani table ho to driver_contact column jod do. */
        await sql.query(`ALTER TABLE trips ADD COLUMN IF NOT EXISTS
          driver_contact TEXT NOT NULL DEFAULT ''`);
        /* Trip seed BAND hai: fresh database zero trips se shuru. */
        await sql.query(`CREATE TABLE IF NOT EXISTS drivers (
          id SERIAL PRIMARY KEY,
          name TEXT NOT NULL DEFAULT '',
          contact TEXT NOT NULL DEFAULT '',
          alt_contact TEXT NOT NULL DEFAULT '',
          car TEXT NOT NULL DEFAULT '',
          active BOOLEAN NOT NULL DEFAULT TRUE,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )`);
        /* Driver number duplicate rokne ka DB-level jaal bhi hai
         * (app-level dedupe ke upar). Khaali contact par nahi lagta. */
        await sql.query(`CREATE UNIQUE INDEX IF NOT EXISTS
          drivers_contact_unique ON drivers (contact) WHERE contact <> ''`);
        const drows = await sql.query('SELECT COUNT(*)::int AS n FROM drivers');
        if (drows[0].n === 0) {
          for (const seed of SEED_DRIVERS) await pgSeedDriver(seed);
        }
      })();
      /* Setup fail ho jaye (network/DB band) to ready reset karo,
       * warna har agli request wahi purani rejection par atki
       * rahegi aur DB wapas aane par bhi site nahi chalegi. */
      ready.catch(() => { ready = null; });
    }
    return ready;
  }

  function cacheFresh(cache) {
    return cache && (nowFn() - cache.fetchedAt) < cacheTtlMs;
  }

  async function basisTrips() {
    await ensurePg();
    if (cacheFresh(tripCache)) {
      return { trips: cloneRows(tripCache.trips),
               fetchedAt: tripCache.fetchedAt, fromCache: true };
    }
    const sql = sqlFn();
    const rows = await sql.query(
      'SELECT * FROM trips ORDER BY date ASC, time ASC, id ASC');
    const trips = TripLogic.sortTrips(rows.map(canonicalRow));
    tripCache = { trips: cloneRows(trips), fetchedAt: nowFn() };
    return { trips: cloneRows(trips),
             fetchedAt: tripCache.fetchedAt, fromCache: false };
  }

  async function basisDrivers() {
    await ensurePg();
    if (cacheFresh(driverCache)) {
      return { drivers: cloneRows(driverCache.drivers),
               fetchedAt: driverCache.fetchedAt, fromCache: true };
    }
    const sql = sqlFn();
    const rows = await sql.query(
      'SELECT * FROM drivers ORDER BY lower(name) ASC, id ASC');
    const drivers = TripLogic.sortDrivers(rows.map(canonicalDriver));
    driverCache = { drivers: cloneRows(drivers), fetchedAt: nowFn() };
    return { drivers: cloneRows(drivers),
             fetchedAt: driverCache.fetchedAt, fromCache: false };
  }

  /* Write ke baad cache nayi state se update karo. Basis cache se
   * aaya tha to fetchedAt purana hi rehta hai (umar aage nahi
   * badhti), taaki dusre instance ke changes TTL ke baad dikhein. */
  function updateTripCache(trips, basis) {
    tripCache = { trips: cloneRows(TripLogic.sortTrips(trips)),
                  fetchedAt: basis.fetchedAt };
  }

  function updateDriverCache(drivers, basis) {
    driverCache = { drivers: cloneRows(TripLogic.sortDrivers(drivers)),
                    fetchedAt: basis.fetchedAt };
  }

  return {
    async listDrivers() {
      const basis = await basisDrivers();
      return basis.drivers;
    },
    async insertDriver(driver) {
      const basis = await basisDrivers();
      const result = await insertDriverWithDedupe(
        basis.drivers, driver, pgInsertDriver);
      if (result.driver) {
        updateDriverCache(
          basis.drivers.concat([canonicalDriver(result.driver)]), basis);
      }
      return result;
    },
    async updateDriver(id, patch) {
      let basis = await basisDrivers();
      let current = basis.drivers.find(d => String(d.id) === String(id));
      if (!current && basis.fromCache) {
        driverCache = null;
        basis = await basisDrivers();
        current = basis.drivers.find(d => String(d.id) === String(id));
      }
      if (!current) return null;
      const merged = Object.assign({}, current);
      for (const f of DRIVER_FIELDS) {
        if (patch[f] !== undefined) merged[f] = patch[f];
      }
      const d = normalizeDriver(merged);
      assertNoDriverConflictOnUpdate(basis.drivers, current, d);
      const sql = sqlFn();
      const rows = await sql.query(
        `UPDATE drivers SET ${DRIVER_FIELDS.map((f, i) => `${f} = $${i + 1}`).join(', ')},
         updated_at = now() WHERE id = $${DRIVER_FIELDS.length + 1} RETURNING *`,
        DRIVER_FIELDS.map(f => d[f]).concat([id]));
      if (!rows[0]) return null;
      const saved = canonicalDriver(rows[0]);
      updateDriverCache(basis.drivers.map(x =>
        String(x.id) === String(id) ? saved : x), basis);
      return saved;
    },
    async list(date) {
      const basis = await basisTrips();
      return basis.trips.filter(t => !date || t.date === date);
    },
    async insertMany(trips) {
      const basis = await basisTrips();
      const result = await insertWithDedupe(basis.trips, trips, pgInsert);
      if (result.trips.length) {
        updateTripCache(basis.trips.concat(result.trips), basis);
      }
      return result;
    },
    async update(id, patch) {
      let basis = await basisTrips();
      let current = basis.trips.find(t => String(t.id) === String(id));
      if (!current && basis.fromCache) {
        tripCache = null;
        basis = await basisTrips();
        current = basis.trips.find(t => String(t.id) === String(id));
      }
      if (!current) return null;
      const merged = Object.assign({}, current);
      for (const f of FIELDS) {
        if (patch[f] !== undefined) merged[f] = patch[f];
      }
      const t = normalize(merged);
      assertNoPhoneConflictOnUpdate(basis.trips, current, patch, t);
      const sql = sqlFn();
      const rows = await sql.query(
        `UPDATE trips SET ${FIELDS.map((f, i) => `${f} = $${i + 1}`).join(', ')},
         updated_at = now() WHERE id = $${FIELDS.length + 1} RETURNING *`,
        FIELDS.map(f => t[f]).concat([id]));
      if (!rows[0]) return null;
      const saved = canonicalRow(rows[0]);
      updateTripCache(basis.trips.map(x =>
        String(x.id) === String(id) ? saved : x), basis);
      return saved;
    }
  };
}

const pg = createPgBackend(getSql);

/* ---------------- Vercel Blob (legacy/fallback) ----------------
 * Har trip ek alag private blob hai: trips/<id>.json (JSON content).
 * Isse do log ek saath alag trips add karein to koi record overwrite
 * nahi hota. Update sirf usi trip ki blob ko dobara likhta hai.
 * Private blobs server-side SDK get() se padhe jate hain (token env se
 * khud uth jata hai); useCache:false taaki hamesha taaza content mile,
 * CDN cache se purana na aaye.
 */

const BLOB_PREFIX = 'trips/';
const DRIVER_BLOB_PREFIX = 'drivers/';

function blobPathname(id) {
  return BLOB_PREFIX + id + '.json';
}

function driverBlobPathname(id) {
  return DRIVER_BLOB_PREFIX + id + '.json';
}

const sortTrips = TripLogic.sortTrips;

/* client: @vercel/blob module (ya test me in-memory fake, wahi shape:
 * put(pathname, body, options), list(options), get(pathname, options)).
 *
 * Speed: pehle har trip blob ek-ek karke (sequential) padhi jati thi,
 * isliye list me seconds lagte the. Ab:
 * - Blob contents parallel padhe jate hain (ek saath kai get).
 * - Trip list ka in-memory cache hai (default 60 second, Blob operations bachane ke liye).
 *   GET cache se jawab deta hai jab tak cache taaza hai. Har write
 *   (insert/update) cache ko turant nayi state se update karta hai,
 *   isliye save ke turant baad wahi number dobara bhejo to duplicate
 *   pakda jata hai, aur list me nayi trip turant dikhti hai.
 * - Dedupe/update ka basis cache tabhi banta hai jab cache isi
 *   instance ne TTL ke andar bhara/update kiya ho; warna pehle fresh
 *   read hota hai. Cache par based write cache ki umar (fetchedAt)
 *   aage nahi badhata, taaki dusre instance ke changes zyada der
 *   chhupe na rahein.
 * Caveat: cache per-instance hai. Dusre serverless instance par hua
 * write is instance ko TTL (60s) ke baad fresh read par dikhega; us
 * beech yahan ka GET purani list de sakta hai aur dedupe basis bhi
 * wahi purani list ho sakti hai. Ye pehle wale hamesha-fresh read se
 * kamzor hai, isliye TTL chhota rakha hai. */
const BLOB_CACHE_TTL_MS = 60000;
const BLOB_READ_CONCURRENCY = 10;

function cloneTrips(trips) {
  return trips.map(t => Object.assign({}, t));
}

/* items par fn parallel chalao, ek saath zyada se zyada `limit`.
 * Result ka order input jaisa hi rehta hai. */
async function mapParallel(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  const workers = [];
  for (let i = 0; i < Math.min(limit, items.length); i++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

function createBlobBackend(client, options) {
  const opts = options || {};
  const cacheTtlMs = opts.cacheTtlMs != null ? opts.cacheTtlMs : BLOB_CACHE_TTL_MS;
  const nowFn = opts.nowFn || Date.now;
  let cache = null; /* { trips, fetchedAt } */
  let inflightRead = null;
  let driverCache = null; /* { drivers, fetchedAt } */
  let inflightDriverRead = null;

  async function listAllBlobs(prefix) {
    const wanted = prefix || BLOB_PREFIX;
    const blobs = [];
    let cursor;
    do {
      const page = await client.list({ prefix: wanted, limit: 1000, cursor });
      for (const blob of page.blobs || []) {
        if (blob.pathname.startsWith(wanted) && blob.pathname.endsWith('.json')) {
          blobs.push(blob);
        }
      }
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return blobs;
  }

  async function readJson(pathname) {
    const result = await client.get(pathname, { access: 'private', useCache: false });
    if (!result || result.statusCode !== 200 || !result.stream) return null;
    const text = await new Response(result.stream).text();
    return JSON.parse(text);
  }

  async function writeTrip(row, allowOverwrite) {
    await client.put(blobPathname(row.id), JSON.stringify(row), {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: Boolean(allowOverwrite),
      contentType: 'application/json',
      cacheControlMaxAge: 60
    });
    return row;
  }

  function newRow(trip, id) {
    const now = new Date().toISOString();
    return Object.assign({ id: id || crypto.randomUUID() }, normalize(trip),
      { created_at: now, updated_at: now });
  }

  /* Fresh read: saari trip blobs parallel padho. Trip seed BAND hai:
   * khaali store par zero trips milengi, purani seed trips wapas
   * nahi aayengi (seed sirf local JSON fallback me hai). */
  async function readFresh() {
    const blobs = await listAllBlobs();
    const read = await mapParallel(blobs, BLOB_READ_CONCURRENCY,
      blob => readJson(blob.pathname));
    let trips = read.filter(Boolean).map(canonicalRow);
    trips = sortTrips(trips);
    cache = { trips: cloneTrips(trips), fetchedAt: nowFn() };
    return { trips: cloneTrips(trips), fetchedAt: cache.fetchedAt, fromCache: false };
  }

  function cacheFresh() {
    return cache && (nowFn() - cache.fetchedAt) < cacheTtlMs;
  }

  /* Basis trips: taaza cache ho to wahi, warna fresh read.
   * Ek saath kai request aayein to ek hi fresh read share hota hai. */
  async function basisTrips() {
    if (cacheFresh()) {
      return { trips: cloneTrips(cache.trips),
               fetchedAt: cache.fetchedAt, fromCache: true };
    }
    if (!inflightRead) {
      inflightRead = readFresh().finally(() => { inflightRead = null; });
    }
    const fresh = await inflightRead;
    return { trips: cloneTrips(fresh.trips),
             fetchedAt: fresh.fetchedAt, fromCache: false };
  }

  /* Write ke baad cache nayi state se update karo. Basis cache se aaya
   * tha to fetchedAt wahi purana rehta hai (umar aage nahi badhti),
   * taaki dusre instance ke changes TTL ke baad dikh jayein. */
  function updateCache(trips, basis) {
    cache = { trips: cloneTrips(sortTrips(trips)), fetchedAt: basis.fetchedAt };
  }

  /* ---------- Driver master list (Blob) ----------
   * Har driver apni private blob hai: drivers/<id>.json. Cache aur
   * seed ka raasta trips jaisa hi hai: list khaali ho to owner ki
   * fleet seed hoti hai (fixed ids, allowOverwrite false), warna
   * maujood list hi chalti hai, edits kabhi overwrite nahi hote. */
  function cloneDrivers(drivers) {
    return drivers.map(d => Object.assign({}, d));
  }

  async function writeDriver(row, allowOverwrite) {
    await client.put(driverBlobPathname(row.id), JSON.stringify(row), {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: Boolean(allowOverwrite),
      contentType: 'application/json',
      cacheControlMaxAge: 60
    });
    return row;
  }

  function newDriverRow(driver, id) {
    const now = new Date().toISOString();
    return Object.assign({ id: id || crypto.randomUUID() },
      normalizeDriver(driver), { created_at: now, updated_at: now });
  }

  async function readFreshDrivers() {
    const blobs = await listAllBlobs(DRIVER_BLOB_PREFIX);
    let drivers;
    if (blobs.length === 0) {
      const seedRows = SEED_DRIVERS.map((seed, i) =>
        newDriverRow(seed, 'driver-seed-' + (i + 1)));
      await Promise.all(seedRows.map(async row => {
        try {
          await writeDriver(row, false);
        } catch (err) {
          console.error('Driver seed blob likhne me dikkat:', err && err.message);
        }
      }));
      drivers = seedRows.map(canonicalDriver);
    } else {
      const read = await mapParallel(blobs, BLOB_READ_CONCURRENCY,
        blob => readJson(blob.pathname));
      drivers = read.filter(Boolean).map(canonicalDriver);
    }
    drivers = TripLogic.sortDrivers(drivers);
    driverCache = { drivers: cloneDrivers(drivers), fetchedAt: nowFn() };
    return { drivers: cloneDrivers(drivers),
             fetchedAt: driverCache.fetchedAt, fromCache: false };
  }

  function driverCacheFresh() {
    return driverCache && (nowFn() - driverCache.fetchedAt) < cacheTtlMs;
  }

  async function basisDrivers() {
    if (driverCacheFresh()) {
      return { drivers: cloneDrivers(driverCache.drivers),
               fetchedAt: driverCache.fetchedAt, fromCache: true };
    }
    if (!inflightDriverRead) {
      inflightDriverRead = readFreshDrivers()
        .finally(() => { inflightDriverRead = null; });
    }
    const fresh = await inflightDriverRead;
    return { drivers: cloneDrivers(fresh.drivers),
             fetchedAt: fresh.fetchedAt, fromCache: false };
  }

  function updateDriverCache(drivers, basis) {
    driverCache = {
      drivers: cloneDrivers(TripLogic.sortDrivers(drivers)),
      fetchedAt: basis.fetchedAt
    };
  }

  return {
    async list(date) {
      const basis = await basisTrips();
      return basis.trips.filter(t => !date || t.date === date);
    },
    async insertMany(trips) {
      const basis = await basisTrips();
      const result = await insertWithDedupe(basis.trips, trips,
        trip => writeTrip(newRow(trip), false));
      if (result.trips.length) {
        updateCache(basis.trips.concat(result.trips.map(canonicalRow)), basis);
      }
      return result;
    },
    async update(id, patch) {
      let basis = await basisTrips();
      let existing = basis.trips.find(t => String(t.id) === String(id));
      if (!existing && basis.fromCache) {
        /* Trip cache me nahi hai matlab dusre instance ne abhi add ki
         * hogi — null bolne se pehle ek fresh read kar lo. */
        cache = null;
        basis = await basisTrips();
        existing = basis.trips.find(t => String(t.id) === String(id));
      }
      if (!existing) return null;
      const merged = Object.assign({}, existing);
      for (const f of FIELDS) {
        if (patch[f] !== undefined) merged[f] = patch[f];
      }
      /* normalize status bhi sambhalta hai: driver milte hi
       * not_assigned khud assigned ho jata hai, aage ke status
       * (en_route/picked_up/done) peeche nahi jate. */
      const normalized = normalize(merged);
      assertNoPhoneConflictOnUpdate(basis.trips, existing, patch, normalized);
      const row = Object.assign({ id: existing.id }, normalized, {
        created_at: existing.created_at || new Date().toISOString(),
        updated_at: new Date().toISOString()
      });
      const saved = await writeTrip(row, true);
      updateCache(basis.trips.map(t =>
        String(t.id) === String(id) ? canonicalRow(saved) : t), basis);
      return saved;
    },
    async listDrivers() {
      const basis = await basisDrivers();
      return basis.drivers;
    },
    async insertDriver(driver) {
      const basis = await basisDrivers();
      const result = await insertDriverWithDedupe(basis.drivers, driver,
        d => writeDriver(newDriverRow(d), false));
      if (result.driver) {
        updateDriverCache(
          basis.drivers.concat([canonicalDriver(result.driver)]), basis);
      }
      return result;
    },
    async updateDriver(id, patch) {
      let basis = await basisDrivers();
      let existing = basis.drivers.find(d => String(d.id) === String(id));
      if (!existing && basis.fromCache) {
        driverCache = null;
        basis = await basisDrivers();
        existing = basis.drivers.find(d => String(d.id) === String(id));
      }
      if (!existing) return null;
      const merged = Object.assign({}, existing);
      for (const f of DRIVER_FIELDS) {
        if (patch[f] !== undefined) merged[f] = patch[f];
      }
      const normalized = normalizeDriver(merged);
      assertNoDriverConflictOnUpdate(basis.drivers, existing, normalized);
      const row = Object.assign({ id: existing.id }, normalized, {
        created_at: existing.created_at || new Date().toISOString(),
        updated_at: new Date().toISOString()
      });
      const saved = await writeDriver(row, true);
      updateDriverCache(basis.drivers.map(d =>
        String(d.id) === String(id) ? canonicalDriver(saved) : d), basis);
      return saved;
    }
  };
}

let blobBackend = null;
function getBlobBackend() {
  if (!blobBackend) blobBackend = createBlobBackend(require('@vercel/blob'));
  return blobBackend;
}

/* ---------------- JSON file store (local testing only) ---------------- */

function storePath() {
  if (process.env.LOCAL_STORE_PATH) return process.env.LOCAL_STORE_PATH;
  const dir = path.join(__dirname, '..', 'data');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { /* fall through */ }
  return path.join(dir, 'trips.json');
}

function readStore() {
  const file = storePath();
  if (!fs.existsSync(file)) return null;
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
}

function writeStore(store) {
  fs.writeFileSync(storePath(), JSON.stringify(store, null, 2));
}

function ensureStore() {
  let store = readStore();
  if (!store || !Array.isArray(store.trips)) {
    store = { nextId: 1, trips: [] };
    for (const seed of SEED_TRIPS) {
      store.trips.push(Object.assign({ id: store.nextId++ }, normalize(seed),
        { created_at: new Date().toISOString(), updated_at: new Date().toISOString() }));
    }
    writeStore(store);
  }
  /* Purani local file me drivers nahi honge: fleet seed kar do.
   * Ek baar drivers array ban gaya to dobara seed nahi hota,
   * owner ke edits bane rehte hain. */
  if (!Array.isArray(store.drivers)) {
    store.drivers = [];
    store.nextDriverId = 1;
    for (const seed of SEED_DRIVERS) {
      store.drivers.push(Object.assign({ id: store.nextDriverId++ },
        normalizeDriver(seed),
        { created_at: new Date().toISOString(), updated_at: new Date().toISOString() }));
    }
    writeStore(store);
  }
  if (!store.nextDriverId) {
    store.nextDriverId = store.drivers.reduce(
      (max, d) => Math.max(max, +d.id || 0), 0) + 1;
  }
  return store;
}

const fileStore = {
  async list(date) {
    const store = ensureStore();
    return TripLogic.sortTrips(store.trips
      .filter(t => !date || t.date === date)
      .map(canonicalRow));
  },
  async insertMany(trips) {
    const store = ensureStore();
    const result = await insertWithDedupe(store.trips.map(canonicalRow), trips,
      async trip => {
        const row = Object.assign({ id: store.nextId++ }, normalize(trip),
          { created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
        store.trips.push(row);
        return row;
      });
    writeStore(store);
    return result;
  },
  async update(id, patch) {
    const store = ensureStore();
    const index = store.trips.findIndex(t => String(t.id) === String(id));
    if (index < 0) return null;
    const existing = canonicalRow(store.trips[index]);
    const merged = Object.assign({}, existing);
    for (const f of FIELDS) {
      if (patch[f] !== undefined) merged[f] = patch[f];
    }
    const normalized = normalize(merged);
    assertNoPhoneConflictOnUpdate(
      store.trips.map(canonicalRow), existing, patch, normalized);
    const row = Object.assign({ id: existing.id }, normalized, {
      created_at: existing.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString()
    });
    store.trips[index] = row;
    writeStore(store);
    return row;
  },
  async listDrivers() {
    const store = ensureStore();
    return TripLogic.sortDrivers(store.drivers.map(canonicalDriver));
  },
  async insertDriver(driver) {
    const store = ensureStore();
    const result = await insertDriverWithDedupe(
      store.drivers.map(canonicalDriver), driver,
      async d => {
        const row = Object.assign({ id: store.nextDriverId++ },
          normalizeDriver(d),
          { created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
        store.drivers.push(row);
        return row;
      });
    writeStore(store);
    return result;
  },
  async updateDriver(id, patch) {
    const store = ensureStore();
    const index = store.drivers.findIndex(d => String(d.id) === String(id));
    if (index < 0) return null;
    const existing = canonicalDriver(store.drivers[index]);
    const merged = Object.assign({}, existing);
    for (const f of DRIVER_FIELDS) {
      if (patch[f] !== undefined) merged[f] = patch[f];
    }
    const normalized = normalizeDriver(merged);
    assertNoDriverConflictOnUpdate(
      store.drivers.map(canonicalDriver), existing, normalized);
    const row = Object.assign({ id: existing.id }, normalized, {
      created_at: existing.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString()
    });
    store.drivers[index] = row;
    writeStore(store);
    return row;
  }
};

/* ---------------- Degraded fallback (Blob band ho to) ----------------
 * 13 Dec 2026 ko Vercel Blob store free operations quota khatm hone
 * par suspend ho gaya aur site par data dikhna band ho gaya. Isliye:
 * DATABASE_URL na ho aur Blob read/write fail ho jaye, to GET par
 * HTTP 500 ki jagah aakhri known snapshot (neeche) degraded:true ke
 * saath milta hai, taaki board par purana data to dikhe. Writes
 * server par nahi hote: DB_DEGRADED (503) milta hai aur client nayi
 * entry usi phone/browser ke localStorage me save karta hai.
 * Ek baar fail hone ke baad 10 minute tak Blob ko dobara try hi nahi
 * karte (suspended store par operations barbaad na hon); cooldown ke
 * baad ek fresh try hota hai, quota reset ho gaya ho to asli data
 * khud wapas aa jata hai. DATABASE_URL (Neon) set hote hi ye raasta
 * bilkul nahi chalta, Postgres hi sab kuch hai. */

/* Aakhri known trips (outage se pehle, 12-13 Dec 2026 observed).
 * Jo field pakka nahi pata wo khaali hai, kuch invent nahi kiya. */
const SNAPSHOT_TRIPS = [
  { id: 'snapshot-1', guest_name: 'Rakesh Jain', contact: '9320473608',
    adults: 1, children: 0, pickup: 'Panvel station', drop_location: '',
    date: '2026-12-12', time: '12:15', train_time: '', driver: 'Mahendra',
    driver_contact: '8369253742', car: 'MH47 BY 8541 Desire',
    status: 'done', notes: '' },
  { id: 'snapshot-2', guest_name: 'Rohit Jain', contact: '',
    adults: 1, children: 0, pickup: 'Resort', drop_location: 'Panvel',
    date: '2026-12-12', time: '18:35', train_time: '', driver: 'Shyam',
    driver_contact: '9004242744', car: '4025 Desire',
    status: 'assigned', notes: '' },
  { id: 'snapshot-3', guest_name: 'Nilesh ji', contact: '',
    adults: 1, children: 0, pickup: '', drop_location: '',
    date: '2026-12-12', time: '18:35', train_time: '', driver: 'Shyam',
    driver_contact: '9004242744', car: '4025 Desire',
    status: 'assigned', notes: '' },
  { id: 'snapshot-4', guest_name: 'Magraj ji', contact: '9974963365',
    adults: 1, children: 0, pickup: 'Resort', drop_location: 'Panvel',
    date: '2026-12-12', time: '20:30', train_time: '', driver: 'Mahendra',
    driver_contact: '8369253742', car: 'MH47 BY 8541 Desire',
    status: 'assigned', notes: '' },
  { id: 'snapshot-5', guest_name: 'Pushpak ji', contact: '9036255910',
    adults: 2, children: 2, pickup: '', drop_location: 'Lonavala',
    date: '2026-12-12', time: '21:00', train_time: '22:30', driver: 'Deepak',
    driver_contact: '9967413262', car: 'MH47 BY 5657 Innova Crysta',
    status: 'assigned', notes: '' },
  { id: 'snapshot-6', guest_name: 'Gaurav + 4', contact: '9886157221',
    adults: 5, children: 0, pickup: 'Resort', drop_location: 'Borivali',
    date: '2026-12-12', time: '22:30', train_time: '', driver: 'Padmanabh',
    driver_contact: '8828044401', car: '9199 Kia',
    status: 'assigned', notes: '' },
  { id: 'snapshot-7', guest_name: 'Shubhas', contact: '',
    adults: 1, children: 0, pickup: '', drop_location: '',
    date: '2026-12-13', time: '04:30', train_time: '', driver: '',
    driver_contact: '', car: '', status: 'not_assigned', notes: '' },
  { id: 'snapshot-8', guest_name: 'Rajendra', contact: '',
    adults: 1, children: 0, pickup: '', drop_location: '',
    date: '2026-12-13', time: '08:15', train_time: '', driver: '',
    driver_contact: '', car: '', status: 'not_assigned', notes: '' },
  { id: 'snapshot-9', guest_name: 'Shripal', contact: '9724032915',
    adults: 2, children: 0, pickup: '', drop_location: 'Lonavala',
    date: '2026-12-13', time: '09:00', train_time: '10:30', driver: '',
    driver_contact: '', car: '', status: 'not_assigned', notes: '' }
].map(t => Object.assign({}, t, {
  created_at: '2026-12-12T00:00:00.000Z',
  updated_at: '2026-12-12T00:00:00.000Z'
}));

function snapshotTrips(date) {
  return sortTrips(SNAPSHOT_TRIPS
    .filter(t => !date || t.date === date)
    .map(t => Object.assign({}, t)));
}

function snapshotDrivers() {
  return TripLogic.sortDrivers(SEED_DRIVERS.map((seed, i) =>
    Object.assign({ id: 'driver-seed-' + (i + 1) }, normalizeDriver(seed), {
      created_at: '2026-12-12T00:00:00.000Z',
      updated_at: '2026-12-12T00:00:00.000Z'
    })));
}

function degradedError() {
  const err = new Error(
    'Database abhi band hai. Nayi entry is phone/browser me save hogi.');
  err.code = 'DB_DEGRADED';
  err.statusCode = 503;
  err.degraded = true;
  return err;
}

const DEGRADED_COOLDOWN_MS = 10 * 60 * 1000;

/* inner backend (Blob) ke upar degraded jaal. list/listDrivers
 * { trips|drivers, degraded } dete hain; writes degraded me
 * DB_DEGRADED throw karte hain taaki client local save kare.
 * Duplicate wale error (409) kabhi degraded nahi bante. */
function createDegradedFallback(inner, options) {
  const opts = options || {};
  const cooldownMs = opts.cooldownMs != null
    ? opts.cooldownMs : DEGRADED_COOLDOWN_MS;
  const nowFn = opts.nowFn || Date.now;
  let degradedUntil = 0;

  function inCooldown() { return nowFn() < degradedUntil; }
  function markDegraded(err) {
    degradedUntil = nowFn() + cooldownMs;
    console.error('Database band hai, degraded snapshot chal raha hai:',
      err && err.message);
  }
  function isDuplicate(err) {
    return err && (err.code === 'DUPLICATE_PHONE' ||
      err.code === 'DUPLICATE_DRIVER_PHONE');
  }

  async function read(callInner, snapshotFn, key) {
    if (inCooldown()) {
      const out = { degraded: true };
      out[key] = snapshotFn();
      return out;
    }
    try {
      const value = await callInner();
      const out = { degraded: false };
      out[key] = value;
      return out;
    } catch (err) {
      markDegraded(err);
      const out = { degraded: true };
      out[key] = snapshotFn();
      return out;
    }
  }

  async function write(callInner) {
    if (inCooldown()) throw degradedError();
    try {
      return await callInner();
    } catch (err) {
      if (isDuplicate(err)) throw err;
      markDegraded(err);
      throw degradedError();
    }
  }

  return {
    listResult: date => read(
      () => inner.list(date), () => snapshotTrips(date), 'trips'),
    listDriversResult: () => read(
      () => inner.listDrivers(), () => snapshotDrivers(), 'drivers'),
    async list(date) { return (await this.listResult(date)).trips; },
    async listDrivers() { return (await this.listDriversResult()).drivers; },
    insertMany: trips => write(() => inner.insertMany(trips)),
    update: (id, patch) => write(() => inner.update(id, patch)),
    insertDriver: driver => write(() => inner.insertDriver(driver)),
    updateDriver: (id, patch) => write(() => inner.updateDriver(id, patch)),
    isDegraded: () => inCooldown()
  };
}

let blobWithFallback = null;
function getBlobWithFallback() {
  if (!blobWithFallback) {
    blobWithFallback = createDegradedFallback(getBlobBackend());
  }
  return blobWithFallback;
}

/* ---------------- Public API ---------------- */

function backend() {
  /* DATABASE_URL pehle: Neon Postgres production hai, Blob token
   * bacha bhi ho to Postgres hi chalega, degraded raasta band. */
  if (process.env.DATABASE_URL) return pg;
  if (process.env.BLOB_READ_WRITE_TOKEN) return getBlobWithFallback();
  return fileStore;
}

/* GET ke liye degraded flag ke saath. Postgres/local par hamesha
 * degraded:false; Blob band ho to snapshot + degraded:true. */
async function listTripsResult(date) {
  const b = backend();
  if (b.listResult) return b.listResult(date);
  return { trips: await b.list(date), degraded: false };
}

async function listDriversResult() {
  const b = backend();
  if (b.listDriversResult) return b.listDriversResult();
  return { drivers: await b.listDrivers(), degraded: false };
}

module.exports = {
  listTrips: date => backend().list(date),
  listTripsResult,
  insertTrips: trips => backend().insertMany(trips),
  updateTrip: (id, patch) => backend().update(id, patch),
  listDrivers: () => backend().listDrivers(),
  listDriversResult,
  insertDriver: driver => backend().insertDriver(driver),
  updateDriver: (id, patch) => backend().updateDriver(id, patch),
  usingPostgres: () => Boolean(process.env.DATABASE_URL),
  usingBlob: () => !process.env.DATABASE_URL && Boolean(process.env.BLOB_READ_WRITE_TOKEN),
  /* Test ke liye: in-memory fake blob client ke saath backend banao.
   * Production me hamesha asli @vercel/blob client hi lagta hai. */
  createBlobBackend,
  /* Test ke liye: fake SQL client ke saath Postgres backend banao.
   * Production me hamesha asli Neon client hi lagta hai. */
  createPgBackend,
  /* Test ke liye: degraded fallback wrapper + snapshot. */
  createDegradedFallback,
  SNAPSHOT_TRIPS,
  snapshotTrips,
  snapshotDrivers,
  /* Dedupe/status helpers (public/logic.js se, test aur API ke liye) */
  normalizePhone: TripLogic.normalizePhone,
  isDuplicateTrip: TripLogic.isDuplicateTrip,
  findPhoneConflict: TripLogic.findPhoneConflict,
  partitionDuplicates: TripLogic.partitionDuplicates,
  statusKey: TripLogic.statusKey,
  SEED_TRIPS,
  SEED_DRIVERS
};
