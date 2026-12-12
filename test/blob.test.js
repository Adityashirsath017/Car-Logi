'use strict';
/* Vercel Blob backend test — in-memory fake client ke saath.
 * Asli Vercel Blob kabhi call nahi hota, koi token nahi chahiye.
 * Fake SDK jaisa behave karta hai: bina allowOverwrite ke existing
 * pathname par put error deta hai, list cursor pagination deta hai,
 * get private blob ka stream deta hai. */
const assert = require('assert');
const db = require('../lib/db');

function makeFakeBlobClient() {
  const store = new Map(); /* pathname -> { content, options } */
  const calls = { put: [], list: [], get: [] };
  return {
    store,
    calls,
    async put(pathname, body, options) {
      calls.put.push({ pathname, options });
      if (store.has(pathname) && !options.allowOverwrite) {
        throw new Error('Blob already exists: ' + pathname);
      }
      store.set(pathname, { content: String(body), options });
      return { pathname, url: 'https://fake.blob/' + pathname };
    },
    async list(options = {}) {
      calls.list.push(options);
      const prefix = options.prefix || '';
      const all = [...store.keys()].filter(p => p.startsWith(prefix)).sort();
      /* Page size jaan-boojh kar chhota, taaki cursor pagination test ho. */
      const limit = Math.min(options.limit || 1000, 2);
      const start = options.cursor ? parseInt(options.cursor, 10) : 0;
      const page = all.slice(start, start + limit);
      const hasMore = start + limit < all.length;
      return {
        blobs: page.map(pathname => ({ pathname, url: 'https://fake.blob/' + pathname })),
        cursor: hasMore ? String(start + limit) : undefined,
        hasMore
      };
    },
    async get(pathname, options) {
      calls.get.push({ pathname, options });
      const entry = store.get(pathname);
      if (!entry) return null;
      return {
        statusCode: 200,
        stream: new Response(entry.content).body,
        blob: { pathname, contentType: 'application/json' }
      };
    }
  };
}

(async () => {
  const fake = makeFakeBlobClient();
  const backend = db.createBlobBackend(fake);

  /* Seed: khaali store par 4 seed trips, time order me */
  let trips = await backend.list();
  assert.strictEqual(trips.length, 4, 'khaali store par 4 seed trips');
  assert.deepStrictEqual(trips.map(t => t.guest_name),
    ['Magraj ji', 'Pushpak ji', 'Gaurav + 4', 'Shripal']);
  assert.deepStrictEqual(trips.map(t => t.date + ' ' + t.time),
    ['2026-12-12 20:30', '2026-12-12 21:00', '2026-12-12 22:30', '2026-12-13 09:00']);
  assert.strictEqual(trips[1].adults, 2);
  assert.strictEqual(trips[1].children, 2);
  assert.strictEqual(trips[1].train_time, '22:30');
  assert.strictEqual(trips[2].adults, 5);
  assert.ok(trips.every(t => t.driver === '' && t.car === ''),
    'seed me driver/car invent nahi hona chahiye');
  assert.ok(trips.every(t => t.status === 'Not assigned'));
  /* Har trip apni private blob hai, sahi options ke saath */
  assert.strictEqual(fake.store.size, 4);
  for (const [pathname, entry] of fake.store) {
    assert.ok(pathname.startsWith('trips/') && pathname.endsWith('.json'), pathname);
    assert.strictEqual(entry.options.access, 'private');
    assert.strictEqual(entry.options.addRandomSuffix, false);
    assert.strictEqual(entry.options.allowOverwrite, false);
  }
  /* Private reads hamesha access private + useCache false se */
  assert.ok(fake.calls.get.length > 0);
  assert.ok(fake.calls.get.every(c =>
    c.options.access === 'private' && c.options.useCache === false));
  /* Pagination chala: 4 blobs, page size 2 -> ek se zyada list call */
  assert.ok(fake.calls.list.length > 1, 'cursor pagination use hona chahiye');

  /* Dusra backend instance (naya server) dobara seed nahi karta */
  const backend2 = db.createBlobBackend(fake);
  trips = await backend2.list();
  assert.strictEqual(trips.length, 4, 'dobara seed nahi hona chahiye');
  assert.strictEqual(fake.store.size, 4);

  /* Date filter */
  trips = await backend.list('2026-12-12');
  assert.strictEqual(trips.length, 3);
  assert.deepStrictEqual(trips.map(t => t.time), ['20:30', '21:00', '22:30']);

  /* Add: naya trip, unique id, list me time ke hisaab se sabse pehle */
  const inserted = await backend.insertMany([{
    guest_name: 'Test Guest', contact: '9000000000', adults: 2, children: 0,
    pickup: 'Resort', drop_location: 'Pune', date: '2026-12-12',
    time: '18:45', train_time: '', driver: '', car: '',
    status: 'Not assigned', notes: ''
  }]);
  assert.strictEqual(inserted.length, 1);
  const newId = inserted[0].id;
  assert.ok(newId && !String(newId).startsWith('seed-'), 'naya unique id');
  assert.ok(fake.store.has('trips/' + newId + '.json'), 'apni blob bani');
  trips = await backend.list('2026-12-12');
  assert.strictEqual(trips.length, 4);
  assert.strictEqual(trips[0].guest_name, 'Test Guest', 'sabse pehla time sabse upar');
  assert.strictEqual(trips[0].time, '18:45');

  /* Update merge: driver assign -> status khud Assigned, baaki fields bache */
  const updated = await backend.update(newId, { driver: 'Ramesh', car: 'Innova' });
  assert.strictEqual(updated.driver, 'Ramesh');
  assert.strictEqual(updated.car, 'Innova');
  assert.strictEqual(updated.status, 'Assigned', 'driver milte hi Assigned');
  assert.strictEqual(updated.guest_name, 'Test Guest', 'merge me baaki fields bache');
  assert.strictEqual(updated.drop_location, 'Pune');
  assert.strictEqual(updated.created_at, inserted[0].created_at);
  const lastPut = fake.calls.put[fake.calls.put.length - 1];
  assert.strictEqual(lastPut.pathname, 'trips/' + newId + '.json', 'wahi pathname');
  assert.strictEqual(lastPut.options.allowOverwrite, true, 'update overwrite allowed');
  assert.strictEqual(fake.store.size, 5, 'update se nayi blob nahi bani');

  /* Done mark, phir list me bhi wahi dikhe */
  const done = await backend.update(newId, { status: 'Done' });
  assert.strictEqual(done.status, 'Done');
  assert.strictEqual(done.driver, 'Ramesh');
  trips = await backend.list();
  assert.strictEqual(trips.find(t => t.id === newId).status, 'Done');

  /* Jo trip hai hi nahi, uska update null deta hai, kuch banta nahi */
  assert.strictEqual(await backend.update('nahi-hai', { driver: 'X' }), null);
  assert.strictEqual(fake.store.size, 5);

  /* Delete kahin nahi hai: na backend me, na db exports me */
  for (const key of Object.keys(backend)) {
    assert.ok(!/delete|remove|del/i.test(key), 'backend me delete nahi: ' + key);
  }
  for (const key of Object.keys(db)) {
    assert.ok(!/delete|remove/i.test(key), 'db exports me delete nahi: ' + key);
  }

  console.log('blob.test.js PASS — seed/add/list sorted/update merge sahi, delete band hai');
})().catch(err => { console.error(err); process.exit(1); });
