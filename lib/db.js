/*
 * Data layer. Backend chuna jata hai is order me:
 * 1. BLOB_READ_WRITE_TOKEN set hai -> Vercel Blob (private store
 *    "guest-car-logistics-data"). Har trip apni private blob hai:
 *    trips/<id>.json. Ye production backend hai.
 * 2. Warna DATABASE_URL set hai -> Postgres (@neondatabase/serverless),
 *    optional alternative.
 * 3. Warna local JSON file store, SIRF apne computer par testing ke liye.
 *    Production env vars me se koi bhi set ho to file store kabhi nahi chalta.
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
 * hui 7 driver/car wali fleet list sirf tab seed hoti hai jab driver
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
  { name: 'Prince', contact: '7021003719', alt_contact: '', car: '9042 Tempo', active: true }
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

/* ---------------- Postgres (production) ---------------- */

let sqlClient = null;
function getSql() {
  if (!sqlClient) {
    const { neon } = require('@neondatabase/serverless');
    sqlClient = neon(process.env.DATABASE_URL);
  }
  return sqlClient;
}

let pgReady = null;
async function ensurePg() {
  if (!pgReady) {
    pgReady = (async () => {
      const sql = getSql();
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
      const rows = await sql.query('SELECT COUNT(*)::int AS n FROM trips');
      if (rows[0].n === 0) {
        for (const seed of SEED_TRIPS) await pgInsert(seed);
      }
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
      const drows = await sql.query('SELECT COUNT(*)::int AS n FROM drivers');
      if (drows[0].n === 0) {
        for (const seed of SEED_DRIVERS) await pgInsertDriver(seed);
      }
    })();
  }
  return pgReady;
}

async function pgInsert(trip) {
  const sql = getSql();
  const t = normalize(trip);
  const rows = await sql.query(
    `INSERT INTO trips (${FIELDS.join(', ')})
     VALUES (${FIELDS.map((_, i) => '$' + (i + 1)).join(', ')})
     RETURNING *`,
    FIELDS.map(f => t[f])
  );
  return rows[0];
}

async function pgInsertDriver(driver) {
  const sql = getSql();
  const d = normalizeDriver(driver);
  const rows = await sql.query(
    `INSERT INTO drivers (${DRIVER_FIELDS.join(', ')})
     VALUES (${DRIVER_FIELDS.map((_, i) => '$' + (i + 1)).join(', ')})
     RETURNING *`,
    DRIVER_FIELDS.map(f => d[f])
  );
  return canonicalDriver(rows[0]);
}

const pg = {
  async listDrivers() {
    await ensurePg();
    const sql = getSql();
    const rows = await sql.query(
      'SELECT * FROM drivers ORDER BY lower(name) ASC, id ASC');
    return TripLogic.sortDrivers(rows.map(canonicalDriver));
  },
  async insertDriver(driver) {
    await ensurePg();
    const existing = await pg.listDrivers();
    return insertDriverWithDedupe(existing, driver, pgInsertDriver);
  },
  async updateDriver(id, patch) {
    await ensurePg();
    const sql = getSql();
    const existingDrivers = await pg.listDrivers();
    const current = existingDrivers.find(d => String(d.id) === String(id));
    if (!current) return null;
    const merged = Object.assign({}, current);
    for (const f of DRIVER_FIELDS) {
      if (patch[f] !== undefined) merged[f] = patch[f];
    }
    const d = normalizeDriver(merged);
    assertNoDriverConflictOnUpdate(existingDrivers, current, d);
    const rows = await sql.query(
      `UPDATE drivers SET ${DRIVER_FIELDS.map((f, i) => `${f} = $${i + 1}`).join(', ')},
       updated_at = now() WHERE id = $${DRIVER_FIELDS.length + 1} RETURNING *`,
      DRIVER_FIELDS.map(f => d[f]).concat([id]));
    return rows[0] ? canonicalDriver(rows[0]) : null;
  },
  async list(date) {
    await ensurePg();
    const sql = getSql();
    const rows = date
      ? await sql.query(
          'SELECT * FROM trips WHERE date = $1 ORDER BY date ASC, time ASC, id ASC', [date])
      : await sql.query('SELECT * FROM trips ORDER BY date ASC, time ASC, id ASC');
    return rows.map(canonicalRow);
  },
  async insertMany(trips) {
    await ensurePg();
    const existing = await pg.list();
    return insertWithDedupe(existing, trips, pgInsert);
  },
  async update(id, patch) {
    await ensurePg();
    const sql = getSql();
    const existingTrips = (await sql.query('SELECT * FROM trips'))
      .map(canonicalRow);
    const current = existingTrips.find(t => String(t.id) === String(id));
    if (!current) return null;
    const merged = Object.assign({}, current);
    for (const f of FIELDS) {
      if (patch[f] !== undefined) merged[f] = patch[f];
    }
    const t = normalize(merged);
    assertNoPhoneConflictOnUpdate(existingTrips, current, patch, t);
    const rows = await sql.query(
      `UPDATE trips SET ${FIELDS.map((f, i) => `${f} = $${i + 1}`).join(', ')},
       updated_at = now() WHERE id = $${FIELDS.length + 1} RETURNING *`,
      FIELDS.map(f => t[f]).concat([id]));
    return rows[0] ? canonicalRow(rows[0]) : null;
  }
};

/* ---------------- Vercel Blob (production) ----------------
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
 * - Trip list ka short-lived in-memory cache hai (default 8 second).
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
 * write is instance ko TTL (8s) ke baad fresh read par dikhega; us
 * beech yahan ka GET purani list de sakta hai aur dedupe basis bhi
 * wahi purani list ho sakti hai. Ye pehle wale hamesha-fresh read se
 * kamzor hai, isliye TTL chhota rakha hai. */
const BLOB_CACHE_TTL_MS = 8000;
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

  /* Fresh read: ek hi list call se seed-check aur trips dono.
   * Store khaali ho to seed likho aur wahi rows cache karo, dobara
   * list/read nahi. Seed ids fixed hain aur allowOverwrite false hai,
   * isliye do server ek saath seed karein to bhi duplicate nahi
   * banta — jo pehle likh gaya wahi rehta hai. */
  async function readFresh() {
    const blobs = await listAllBlobs();
    let trips;
    if (blobs.length === 0) {
      const seedRows = SEED_TRIPS.map((seed, i) => newRow(seed, 'seed-' + (i + 1)));
      await Promise.all(seedRows.map(async row => {
        try {
          await writeTrip(row, false);
        } catch (err) {
          /* Dusre instance ne wahi seed blob pehle likh di — theek hai,
           * record maujood hai. */
          console.error('Seed blob likhne me dikkat:', err && err.message);
        }
      }));
      trips = seedRows.map(canonicalRow);
    } else {
      const read = await mapParallel(blobs, BLOB_READ_CONCURRENCY,
        blob => readJson(blob.pathname));
      trips = read.filter(Boolean).map(canonicalRow);
    }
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

/* ---------------- Public API ---------------- */

function backend() {
  if (process.env.BLOB_READ_WRITE_TOKEN) return getBlobBackend();
  if (process.env.DATABASE_URL) return pg;
  return fileStore;
}

module.exports = {
  listTrips: date => backend().list(date),
  insertTrips: trips => backend().insertMany(trips),
  updateTrip: (id, patch) => backend().update(id, patch),
  listDrivers: () => backend().listDrivers(),
  insertDriver: driver => backend().insertDriver(driver),
  updateDriver: (id, patch) => backend().updateDriver(id, patch),
  usingBlob: () => Boolean(process.env.BLOB_READ_WRITE_TOKEN),
  usingPostgres: () => !process.env.BLOB_READ_WRITE_TOKEN && Boolean(process.env.DATABASE_URL),
  /* Test ke liye: in-memory fake blob client ke saath backend banao.
   * Production me hamesha asli @vercel/blob client hi lagta hai. */
  createBlobBackend,
  /* Dedupe/status helpers (public/logic.js se, test aur API ke liye) */
  normalizePhone: TripLogic.normalizePhone,
  isDuplicateTrip: TripLogic.isDuplicateTrip,
  findPhoneConflict: TripLogic.findPhoneConflict,
  partitionDuplicates: TripLogic.partitionDuplicates,
  statusKey: TripLogic.statusKey,
  SEED_TRIPS,
  SEED_DRIVERS
};
