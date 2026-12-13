'use strict';
/* Vercel Blob backend test — in-memory fake client ke saath.
 * Asli Vercel Blob kabhi call nahi hota, koi token nahi chahiye.
 * Fake SDK jaisa behave karta hai: bina allowOverwrite ke existing
 * pathname par put error deta hai, list cursor pagination deta hai,
 * get private blob ka stream deta hai. */
const assert = require('assert');
const db = require('../lib/db');

function makeFakeBlobClient(delayMs) {
  const store = new Map(); /* pathname -> { content, options } */
  const calls = { put: [], list: [], get: [] };
  const wait = () => delayMs
    ? new Promise(r => setTimeout(r, delayMs)) : Promise.resolve();
  return {
    store,
    calls,
    async put(pathname, body, options) {
      await wait();
      calls.put.push({ pathname, options });
      if (store.has(pathname) && !options.allowOverwrite) {
        throw new Error('Blob already exists: ' + pathname);
      }
      store.set(pathname, { content: String(body), options });
      return { pathname, url: 'https://fake.blob/' + pathname };
    },
    async list(options = {}) {
      await wait();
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
      await wait();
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

  /* Trip seed BAND hai: khaali store par zero trips, purani seed
   * trips khud nahi aati. Test ke liye wahi 4 trips haath se daalo. */
  let trips = await backend.list();
  assert.strictEqual(trips.length, 0, 'khaali store par zero trips, seed band hai');
  assert.strictEqual(fake.store.size, 0, 'seed blob nahi bani');
  const seedInsert = await backend.insertMany(db.SEED_TRIPS);
  assert.strictEqual(seedInsert.trips.length, 4, 'test trips insert hue');
  const magrajId = seedInsert.trips.find(t => t.guest_name === 'Magraj ji').id;
  trips = await backend.list();
  assert.strictEqual(trips.length, 4, 'insert ke baad 4 trips, time order me');
  assert.deepStrictEqual(trips.map(t => t.guest_name),
    ['Magraj ji', 'Pushpak ji', 'Gaurav + 4', 'Shripal']);
  assert.deepStrictEqual(trips.map(t => t.date + ' ' + t.time),
    ['2026-12-12 20:30', '2026-12-12 21:00', '2026-12-12 22:30', '2026-12-13 09:00']);
  assert.strictEqual(trips[1].adults, 2);
  assert.strictEqual(trips[1].children, 2);
  assert.strictEqual(trips[1].train_time, '22:30');
  assert.strictEqual(trips[2].adults, 5);
  assert.ok(trips.every(t => t.driver === '' && t.car === '' &&
    t.driver_contact === ''),
    'trips me driver/car/contact invent nahi hona chahiye');
  assert.ok(trips.every(t => t.status === 'not_assigned'));
  /* Har trip apni private blob hai, sahi options ke saath */
  assert.strictEqual(fake.store.size, 4);
  for (const [pathname, entry] of fake.store) {
    assert.ok(pathname.startsWith('trips/') && pathname.endsWith('.json'), pathname);
    assert.strictEqual(entry.options.access, 'private');
    assert.strictEqual(entry.options.addRandomSuffix, false);
    assert.strictEqual(entry.options.allowOverwrite, false);
  }
  /* Khaali list + insert + list: ek hi list call, blob reads nahi
   * (insert cache update karta hai). */
  assert.strictEqual(fake.calls.list.length, 1, 'list call ek hi baar');
  assert.strictEqual(fake.calls.get.length, 0, 'cache se jawab, blob read nahi');

  /* Dusra backend instance (naya server) dobara seed nahi karta.
   * Uska fresh read pagination (page size 2, 4 blobs) aur private
   * reads (access private + useCache false) dono use karta hai. */
  const backend2 = db.createBlobBackend(fake);
  trips = await backend2.list();
  assert.strictEqual(trips.length, 4, 'dusra instance wahi 4 trips padhta hai');
  assert.strictEqual(fake.store.size, 4);
  assert.ok(fake.calls.list.length > 2, 'cursor pagination use hona chahiye');
  assert.ok(fake.calls.get.length > 0);
  assert.ok(fake.calls.get.every(c =>
    c.options.access === 'private' && c.options.useCache === false));

  /* Date filter */
  trips = await backend.list('2026-12-12');
  assert.strictEqual(trips.length, 3);
  assert.deepStrictEqual(trips.map(t => t.time), ['20:30', '21:00', '22:30']);

  /* Add: naya trip, unique id, list me time ke hisaab se sabse pehle */
  const addResult = await backend.insertMany([{
    guest_name: 'Test Guest', contact: '9000000000', adults: 2, children: 0,
    pickup: 'Resort', drop_location: 'Pune', date: '2026-12-12',
    time: '18:45', train_time: '', driver: 'Mahendra',
    driver_contact: '8369253742', car: 'MH47 BY 8541 Desire',
    status: 'assigned', notes: ''
  }]);
  assert.strictEqual(addResult.trips.length, 1);
  assert.strictEqual(addResult.duplicateCount, 0);
  const inserted = addResult.trips;
  assert.strictEqual(inserted[0].driver, 'Mahendra');
  assert.strictEqual(inserted[0].driver_contact, '8369253742',
    'driver_contact save hua');
  assert.strictEqual(inserted[0].car, 'MH47 BY 8541 Desire');
  const newId = inserted[0].id;
  assert.ok(newId && newId !== magrajId, 'naya unique id');
  assert.ok(fake.store.has('trips/' + newId + '.json'), 'apni blob bani');
  trips = await backend.list('2026-12-12');
  assert.strictEqual(trips.length, 4);
  assert.strictEqual(trips[0].guest_name, 'Test Guest', 'sabse pehla time sabse upar');
  assert.strictEqual(trips[0].time, '18:45');

  /* Update merge: driver assign -> status khud Assigned, baaki fields bache */
  const updated = await backend.update(newId,
    { driver: 'Ramesh', driver_contact: '9000000021', car: 'Innova' });
  assert.strictEqual(updated.driver, 'Ramesh');
  assert.strictEqual(updated.driver_contact, '9000000021',
    'driver_contact update hua');
  assert.strictEqual(updated.car, 'Innova');
  assert.strictEqual(updated.status, 'assigned', 'driver milte hi assigned');
  assert.strictEqual(updated.guest_name, 'Test Guest', 'merge me baaki fields bache');
  assert.strictEqual(updated.drop_location, 'Pune');
  assert.strictEqual(updated.created_at, inserted[0].created_at);
  const lastPut = fake.calls.put[fake.calls.put.length - 1];
  assert.strictEqual(lastPut.pathname, 'trips/' + newId + '.json', 'wahi pathname');
  assert.strictEqual(lastPut.options.allowOverwrite, true, 'update overwrite allowed');
  assert.strictEqual(fake.store.size, 5, 'update se nayi blob nahi bani');

  /* Status aage badhta hai: assigned -> en_route -> picked_up -> done.
   * Beech me driver dobara assign karne se status peeche nahi jata. */
  let step = await backend.update(newId, { status: 'en_route' });
  assert.strictEqual(step.status, 'en_route');
  step = await backend.update(newId, { driver: 'Suresh' });
  assert.strictEqual(step.status, 'en_route', 'driver assign se status peeche nahi');
  assert.strictEqual(step.driver, 'Suresh');
  step = await backend.update(newId, { status: 'picked_up' });
  assert.strictEqual(step.status, 'picked_up');
  const done = await backend.update(newId, { status: 'done' });
  assert.strictEqual(done.status, 'done');
  assert.strictEqual(done.driver, 'Suresh');
  trips = await backend.list();
  assert.strictEqual(trips.find(t => t.id === newId).status, 'done');

  /* Duplicate SIRF phone number se hai. Bulk me seed number ki do
   * copies (ek same date/time, ek dusri date/time) aur ek naya number:
   * sirf naya number save, dono copies duplicate report. */
  const sizeBefore = fake.store.size;
  const bulk = await backend.insertMany([
    { guest_name: 'Magraj ji', contact: '+91 99749 63365', adults: 1, children: 0,
      pickup: 'Resort', drop_location: 'Panvel', date: '2026-12-12',
      time: '20:30', train_time: '', driver: '', car: '',
      status: 'not_assigned', notes: '' },
    { guest_name: 'Return Guest', contact: '9974963365', adults: 1, children: 0,
      pickup: 'Panvel', drop_location: 'Resort', date: '2026-12-13',
      time: '08:00', train_time: '', driver: '', car: '',
      status: 'not_assigned', notes: '' },
    { guest_name: 'Naya Guest', contact: '9000000007', adults: 1, children: 0,
      pickup: 'Resort', drop_location: 'Pune', date: '2026-12-13',
      time: '08:00', train_time: '', driver: '', car: '',
      status: 'not_assigned', notes: '' }
  ]);
  assert.strictEqual(bulk.trips.length, 1, 'sirf naya number save hua');
  assert.strictEqual(bulk.trips[0].guest_name, 'Naya Guest');
  assert.strictEqual(bulk.duplicateCount, 2,
    'same number ki dono copies duplicate, date/time alag ho tab bhi');
  assert.strictEqual(bulk.duplicates[0].existingId, magrajId);
  assert.strictEqual(bulk.duplicates[0].existingName, 'Magraj ji');
  assert.strictEqual(bulk.duplicates[1].existingId, magrajId);
  assert.strictEqual(fake.store.size, sizeBefore + 1, 'duplicate ki blob nahi bani');

  /* 3 alag guest, same time/train/route, ek hi car/driver: teeno save */
  const shared = await backend.insertMany([1, 2, 3].map(i => ({
    guest_name: 'Shared Guest ' + i, contact: '910000000' + i,
    adults: 1, children: 0, pickup: 'Resort', drop_location: 'Lonavala',
    date: '2026-12-12', time: '21:00', train_time: '22:30',
    driver: 'Ramesh', car: 'Innova', status: 'assigned', notes: ''
  })));
  assert.strictEqual(shared.trips.length, 3, 'teeno shared guest save hue');
  assert.strictEqual(shared.duplicateCount, 0);
  assert.strictEqual(fake.store.size, sizeBefore + 4);

  /* Sirf duplicate bhejo to kuch save nahi, phir bhi error nahi
   * (naam/route/date/time alag likha ho tab bhi same number duplicate) */
  const onlyDup = await backend.insertMany([
    { guest_name: 'Magraj Bhai', contact: '919974963365', adults: 1, children: 0,
      pickup: 'Resort gate', drop_location: 'Panvel station', date: '2026-12-15',
      time: '07:00', train_time: '', driver: '', car: '',
      status: 'not_assigned', notes: '' }
  ]);
  assert.strictEqual(onlyDup.trips.length, 0);
  assert.strictEqual(onlyDup.duplicateCount, 1);
  assert.strictEqual(fake.store.size, sizeBefore + 4);

  /* Jo trip hai hi nahi, uska update null deta hai, kuch banta nahi */
  assert.strictEqual(await backend.update('nahi-hai', { driver: 'X' }), null);
  assert.strictEqual(fake.store.size, sizeBefore + 4);

  /* Purana display status ('Assigned') wala record canonical padha
   * jata hai, aur update par bhi sahi rehta hai (live data compat). */
  fake.store.set('trips/old-1.json', {
    content: JSON.stringify({ id: 'old-1', guest_name: 'Purana Guest',
      contact: '9000000002', adults: 1, children: 0, pickup: 'Resort',
      drop_location: 'Thane', date: '2026-12-14', time: '10:00',
      train_time: '', driver: 'Ramesh', car: '', status: 'Assigned',
      notes: '', created_at: '2026-12-12T00:00:00.000Z',
      updated_at: '2026-12-12T00:00:00.000Z' }),
    options: { access: 'private' }
  });
  const backend3 = db.createBlobBackend(fake);
  trips = await backend3.list();
  assert.strictEqual(trips.find(t => t.id === 'old-1').status, 'assigned',
    'purana status canonical ho gaya');
  assert.strictEqual(trips.find(t => t.id === 'old-1').driver_contact, '',
    'purana record bina driver_contact ke khaali padha jata hai');
  const oldUpdated = await backend3.update('old-1',
    { car: 'Innova', driver_contact: '8369253742' });
  assert.strictEqual(oldUpdated.status, 'assigned');
  assert.strictEqual(oldUpdated.driver_contact, '8369253742');

  /* Update me number badal kar dusri trip wala number lagana reject hai,
   * aur purana record bilkul nahi badalta. Apna number (+91 format me)
   * rakhna hamesha chalta hai. */
  await assert.rejects(
    backend.update(newId, { contact: '+91 99749 63365' }),
    err => err.code === 'DUPLICATE_PHONE' &&
      err.message.includes('Ye number pehle se save hai (Magraj ji)'));
  trips = await backend.list();
  assert.strictEqual(trips.find(t => t.id === newId).contact, '9000000000',
    'reject hue update se number nahi badla');
  const ownNumber = await backend.update(newId,
    { contact: '+91 90000 00000', notes: 'Apna number rakha' });
  assert.strictEqual(ownNumber.contact, '+91 90000 00000');
  assert.strictEqual(ownNumber.notes, 'Apna number rakha');

  /* Cancelled-only number dobara book ho sakta hai. Uske baad purani
   * cancelled trip ko active karna duplicate hoga, kyunki wahi number
   * ab nayi non-cancelled trip par hai. */
  const cancelledOnly = await backend.insertMany([{
    guest_name: 'Cancel Guest', contact: '9300000001', adults: 1, children: 0,
    pickup: 'Resort', drop_location: 'Pune', date: '2026-12-16',
    time: '09:00', train_time: '', driver: '', car: '',
    status: 'cancelled', notes: ''
  }]);
  assert.strictEqual(cancelledOnly.trips.length, 1);
  const rebooked = await backend.insertMany([{
    guest_name: 'Cancel Guest', contact: '+91 93000 00001', adults: 1,
    children: 0, pickup: 'Resort', drop_location: 'Pune',
    date: '2026-12-17', time: '11:00', train_time: '', driver: '', car: '',
    status: 'not_assigned', notes: ''
  }]);
  assert.strictEqual(rebooked.trips.length, 1,
    'cancelled-only number re-book ho gaya');
  assert.strictEqual(rebooked.duplicateCount, 0);
  await assert.rejects(
    backend.update(cancelledOnly.trips[0].id, { status: 'not_assigned' }),
    err => err.code === 'DUPLICATE_PHONE');

  /* ---------- Cache: list/write ke baad blob dobara nahi padhe jate ----------
   * Alag fake + backend, taaki call counts saaf milein. */
  const fakeC = makeFakeBlobClient();
  const backendC = db.createBlobBackend(fakeC);
  trips = await backendC.list();
  assert.strictEqual(trips.length, 0, 'cache test bhi zero trips se shuru');
  await backendC.insertMany(db.SEED_TRIPS);
  trips = await backendC.list();
  assert.strictEqual(trips.length, 4);
  const listCallsAfterSeed = fakeC.calls.list.length;
  const getCallsAfterSeed = fakeC.calls.get.length;
  trips = await backendC.list();
  trips = await backendC.list('2026-12-12');
  assert.strictEqual(fakeC.calls.list.length, listCallsAfterSeed,
    'cache taaza hai to dobara list call nahi');
  assert.strictEqual(fakeC.calls.get.length, getCallsAfterSeed,
    'cache taaza hai to blob reads nahi');

  /* Write ke turant baad list me nayi trip, bina fresh read ke */
  const cacheAdd = await backendC.insertMany([{
    guest_name: 'Cache Guest', contact: '9400000001', adults: 1, children: 0,
    pickup: 'Resort', drop_location: 'Pune', date: '2026-12-12',
    time: '19:00', train_time: '', driver: '', car: '',
    status: 'not_assigned', notes: ''
  }]);
  assert.strictEqual(cacheAdd.trips.length, 1);
  trips = await backendC.list();
  assert.strictEqual(trips.length, 5, 'write ke baad list updated hai');
  assert.ok(trips.some(t => t.guest_name === 'Cache Guest'));
  assert.strictEqual(fakeC.calls.list.length, listCallsAfterSeed,
    'write+list par fresh read nahi hua');

  /* Save ke turant baad wahi number dobara: duplicate cache se pakda gaya */
  const cacheDup = await backendC.insertMany([{
    guest_name: 'Cache Guest Copy', contact: '+91 94000 00001', adults: 1,
    children: 0, pickup: 'Pune', drop_location: 'Resort',
    date: '2026-12-20', time: '10:00', train_time: '', driver: '', car: '',
    status: 'not_assigned', notes: ''
  }]);
  assert.strictEqual(cacheDup.trips.length, 0, 'duplicate save nahi hua');
  assert.strictEqual(cacheDup.duplicateCount, 1,
    'save ke turant baad duplicate pakda gaya');
  assert.strictEqual(fakeC.store.size, 5, 'duplicate ki blob nahi bani');

  /* Update ke turant baad list me naya status, bina fresh read ke */
  const cacheUpdated = await backendC.update(cacheAdd.trips[0].id,
    { status: 'en_route', driver: 'Mahendra' });
  assert.strictEqual(cacheUpdated.status, 'en_route');
  trips = await backendC.list();
  assert.strictEqual(
    trips.find(t => t.id === cacheAdd.trips[0].id).status, 'en_route',
    'update ke baad list me naya status hai');
  assert.strictEqual(fakeC.calls.list.length, listCallsAfterSeed,
    'update+list par bhi fresh read nahi hua');

  /* TTL khatm hone par fresh read: dusre instance ki trip dikhti hai */
  const fakeT = makeFakeBlobClient();
  const backendT = db.createBlobBackend(fakeT, { cacheTtlMs: 30 });
  trips = await backendT.list();
  assert.strictEqual(trips.length, 0, 'TTL test zero trips se shuru');
  const otherInstance = db.createBlobBackend(fakeT);
  await otherInstance.insertMany([{
    guest_name: 'Dusra Instance Guest', contact: '9400000002', adults: 1,
    children: 0, pickup: 'Resort', drop_location: 'Thane',
    date: '2026-12-12', time: '18:00', train_time: '', driver: '', car: '',
    status: 'not_assigned', notes: ''
  }]);
  trips = await backendT.list();
  assert.strictEqual(trips.length, 0,
    'TTL ke andar dusre instance ka write abhi nahi dikha (cache)');
  await new Promise(r => setTimeout(r, 50));
  trips = await backendT.list();
  assert.strictEqual(trips.length, 1,
    'TTL ke baad fresh read se dusre instance ki trip dikhi');

  /* Parallel reads: har blob read par 60ms latency ho to bhi 4 trips
   * ki list sequential (4 x 60 = 240ms+) se kahin tez aani chahiye. */
  const fakeP = makeFakeBlobClient(60);
  const seeder = db.createBlobBackend(fakeP);
  await seeder.insertMany(db.SEED_TRIPS); /* test trips likh do */
  const reader = db.createBlobBackend(fakeP);
  const started = Date.now();
  trips = await reader.list();
  const elapsed = Date.now() - started;
  assert.strictEqual(trips.length, 4);
  assert.ok(elapsed < 220,
    'parallel list tez honi chahiye, lagi ' + elapsed + 'ms');

  /* Delete kahin nahi hai: na backend me, na db exports me */
  for (const key of Object.keys(backend)) {
    assert.ok(!/delete|remove|del/i.test(key), 'backend me delete nahi: ' + key);
  }
  for (const key of Object.keys(db)) {
    assert.ok(!/delete|remove/i.test(key), 'db exports me delete nahi: ' + key);
  }

  console.log('blob.test.js PASS — no-seed/add/dedupe/status/list sorted/update merge/cache sahi, delete band hai');
})().catch(err => { console.error(err); process.exit(1); });
