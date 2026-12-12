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
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FIELDS = ['guest_name', 'contact', 'adults', 'children', 'pickup',
  'drop_location', 'date', 'time', 'train_time', 'driver', 'car',
  'status', 'notes'];

const SEED_TRIPS = [
  { guest_name: 'Magraj ji', contact: '9974963365', adults: 1, children: 0,
    pickup: 'Resort', drop_location: 'Panvel', date: '2026-12-12',
    time: '20:30', train_time: '', driver: '', car: '',
    status: 'Not assigned', notes: '' },
  { guest_name: 'Pushpak ji', contact: '+919036255910', adults: 2, children: 2,
    pickup: '', drop_location: 'Lonavala', date: '2026-12-12',
    time: '21:00', train_time: '22:30', driver: '', car: '',
    status: 'Not assigned', notes: '' },
  { guest_name: 'Gaurav + 4', contact: '9886157221', adults: 5, children: 0,
    pickup: 'Resort', drop_location: 'Borivali', date: '2026-12-12',
    time: '22:30', train_time: '', driver: '', car: '',
    status: 'Not assigned', notes: '' },
  { guest_name: 'Shripal', contact: '+919724032915', adults: 2, children: 0,
    pickup: '', drop_location: 'Lonavala', date: '2026-12-13',
    time: '09:00', train_time: '10:30', driver: '', car: '',
    status: 'Not assigned', notes: '' }
];

function normalize(input) {
  const t = {};
  for (const f of FIELDS) t[f] = input[f] == null ? '' : input[f];
  t.adults = Math.max(0, parseInt(t.adults, 10) || 0) || 1;
  t.children = Math.max(0, parseInt(t.children, 10) || 0);
  for (const f of FIELDS) if (typeof t[f] === 'string') t[f] = t[f].trim();
  if (!t.status) t.status = t.driver ? 'Assigned' : 'Not assigned';
  if (t.driver && t.status === 'Not assigned') t.status = 'Assigned';
  return t;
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
        car TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'Not assigned',
        notes TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
      const rows = await sql.query('SELECT COUNT(*)::int AS n FROM trips');
      if (rows[0].n === 0) {
        for (const seed of SEED_TRIPS) await pgInsert(seed);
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

const pg = {
  async list(date) {
    await ensurePg();
    const sql = getSql();
    if (date) {
      return sql.query(
        'SELECT * FROM trips WHERE date = $1 ORDER BY date ASC, time ASC, id ASC', [date]);
    }
    return sql.query('SELECT * FROM trips ORDER BY date ASC, time ASC, id ASC');
  },
  async insertMany(trips) {
    await ensurePg();
    const out = [];
    for (const trip of trips) out.push(await pgInsert(trip));
    return out;
  },
  async update(id, patch) {
    await ensurePg();
    const sql = getSql();
    const sets = [];
    const values = [];
    for (const f of FIELDS) {
      if (patch[f] !== undefined) {
        values.push(f === 'adults' || f === 'children'
          ? Math.max(0, parseInt(patch[f], 10) || 0)
          : String(patch[f]).trim());
        sets.push(`${f} = $${values.length}`);
      }
    }
    if (!sets.length) return null;
    values.push(id);
    const rows = await sql.query(
      `UPDATE trips SET ${sets.join(', ')}, updated_at = now()
       WHERE id = $${values.length} RETURNING *`, values);
    return rows[0] || null;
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

function blobPathname(id) {
  return BLOB_PREFIX + id + '.json';
}

function sortTrips(trips) {
  return trips.sort((a, b) =>
    (a.date + a.time).localeCompare(b.date + b.time) ||
    String(a.created_at || '').localeCompare(String(b.created_at || '')) ||
    String(a.id).localeCompare(String(b.id)));
}

/* client: @vercel/blob module (ya test me in-memory fake, wahi shape:
 * put(pathname, body, options), list(options), get(pathname, options)). */
function createBlobBackend(client) {
  async function listAllBlobs() {
    const blobs = [];
    let cursor;
    do {
      const page = await client.list({ prefix: BLOB_PREFIX, limit: 1000, cursor });
      for (const blob of page.blobs || []) {
        if (blob.pathname.startsWith(BLOB_PREFIX) && blob.pathname.endsWith('.json')) {
          blobs.push(blob);
        }
      }
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return blobs;
  }

  async function readTrip(pathname) {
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

  /* Seed sirf tab, jab ek bhi trip blob na ho. Seed ids fixed hain aur
   * allowOverwrite false hai, isliye do server ek saath seed karne ki
   * koshish karein to bhi duplicate nahi banta — jo pehle likh gaya
   * wahi rehta hai, dusre ki put error yahan sambhal li jati hai. */
  let seedReady = null;
  function ensureSeeded() {
    if (!seedReady) {
      seedReady = (async () => {
        const existing = await listAllBlobs();
        if (existing.length > 0) return;
        for (let i = 0; i < SEED_TRIPS.length; i++) {
          try {
            await writeTrip(newRow(SEED_TRIPS[i], 'seed-' + (i + 1)), false);
          } catch (err) {
            /* Dusre instance ne wahi seed blob pehle likh di — theek hai,
             * record maujood hai. Baaki asli errors bhi yahan rukte nahi,
             * agli list me sach dikh jayega. */
            console.error('Seed blob likhne me dikkat:', err && err.message);
          }
        }
      })().catch(err => { seedReady = null; throw err; });
    }
    return seedReady;
  }

  return {
    async list(date) {
      await ensureSeeded();
      const blobs = await listAllBlobs();
      const trips = [];
      for (const blob of blobs) {
        const trip = await readTrip(blob.pathname);
        if (trip) trips.push(trip);
      }
      return sortTrips(trips.filter(t => !date || t.date === date));
    },
    async insertMany(trips) {
      await ensureSeeded();
      const out = [];
      for (const trip of trips) out.push(await writeTrip(newRow(trip), false));
      return out;
    },
    async update(id, patch) {
      await ensureSeeded();
      const existing = await readTrip(blobPathname(id));
      if (!existing) return null;
      const merged = Object.assign({}, existing);
      for (const f of FIELDS) {
        if (patch[f] !== undefined) merged[f] = patch[f];
      }
      /* normalize status bhi sambhalta hai: driver milte hi
       * 'Not assigned' khud 'Assigned' ho jata hai. */
      const row = Object.assign({ id: existing.id }, normalize(merged), {
        created_at: existing.created_at || new Date().toISOString(),
        updated_at: new Date().toISOString()
      });
      return writeTrip(row, true);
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
  return store;
}

const fileStore = {
  async list(date) {
    const store = ensureStore();
    return store.trips
      .filter(t => !date || t.date === date)
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time) || a.id - b.id);
  },
  async insertMany(trips) {
    const store = ensureStore();
    const out = trips.map(trip => {
      const row = Object.assign({ id: store.nextId++ }, normalize(trip),
        { created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
      store.trips.push(row);
      return row;
    });
    writeStore(store);
    return out;
  },
  async update(id, patch) {
    const store = ensureStore();
    const row = store.trips.find(t => String(t.id) === String(id));
    if (!row) return null;
    for (const f of FIELDS) {
      if (patch[f] !== undefined) {
        row[f] = (f === 'adults' || f === 'children')
          ? Math.max(0, parseInt(patch[f], 10) || 0)
          : String(patch[f]).trim();
      }
    }
    row.updated_at = new Date().toISOString();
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
  usingBlob: () => Boolean(process.env.BLOB_READ_WRITE_TOKEN),
  usingPostgres: () => !process.env.BLOB_READ_WRITE_TOKEN && Boolean(process.env.DATABASE_URL),
  /* Test ke liye: in-memory fake blob client ke saath backend banao.
   * Production me hamesha asli @vercel/blob client hi lagta hai. */
  createBlobBackend,
  SEED_TRIPS
};
