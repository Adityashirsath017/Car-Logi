'use strict';
/* Neon Postgres backend test — in-memory fake SQL client ke saath.
 * Asli Neon kabhi call nahi hota, koi DATABASE_URL nahi chahiye.
 * Fake sirf wahi query shapes samajhta hai jo lib/db.js bhejta hai:
 * CREATE/ALTER/INDEX (no-op), COUNT, INSERT ... RETURNING,
 * INSERT ... ON CONFLICT DO NOTHING (seed), SELECT *, UPDATE ... RETURNING.
 * Driver contact par unique index wala behaviour bhi fake me hai. */
const assert = require('assert');
const db = require('../lib/db');

function makeFakeSql() {
  const tables = { trips: [], drivers: [] };
  const seq = { trips: 1, drivers: 1 };
  const calls = [];
  let failNextCreate = false;

  function insertRow(table, columns, params) {
    const row = { id: seq[table]++ };
    columns.forEach((col, i) => { row[col] = params[i]; });
    const now = new Date();
    row.created_at = now;
    row.updated_at = now;
    tables[table].push(row);
    return Object.assign({}, row);
  }

  const sql = {
    tables,
    calls,
    failNextCreate() { failNextCreate = true; },
    async query(text, params) {
      const q = text.replace(/\s+/g, ' ').trim();
      calls.push(q);
      if (/^(CREATE TABLE|ALTER TABLE|CREATE UNIQUE INDEX)/i.test(q)) {
        if (failNextCreate) {
          failNextCreate = false;
          throw new Error('fake DB band hai');
        }
        return [];
      }
      let m = q.match(/^SELECT COUNT\(\*\)::int AS n FROM (\w+)$/i);
      if (m) return [{ n: tables[m[1]].length }];
      m = q.match(/^INSERT INTO (\w+) \(([^)]+)\) VALUES \([^)]+\)(.*)$/i);
      if (m) {
        const table = m[1];
        const columns = m[2].split(',').map(s => s.trim());
        const tail = m[3] || '';
        if (table === 'drivers') {
          const contact = params[columns.indexOf('contact')];
          const exists = contact !== '' &&
            tables.drivers.some(d => d.contact === contact);
          if (exists && /ON CONFLICT/i.test(tail)) return [];
          if (exists) {
            const err = new Error('duplicate key value violates unique constraint');
            err.code = '23505';
            throw err;
          }
        }
        return [insertRow(table, columns, params)];
      }
      m = q.match(/^SELECT \* FROM (\w+)/i);
      if (m) {
        const rows = tables[m[1]].map(r => Object.assign({}, r));
        if (m[1] === 'drivers') {
          rows.sort((a, b) =>
            String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase()));
        }
        return rows;
      }
      m = q.match(/^UPDATE (\w+) SET (.+) WHERE id = \$\d+ RETURNING \*$/i);
      if (m) {
        const table = m[1];
        const assignments = m[2].split(',')
          .map(s => s.trim())
          .filter(s => !/^updated_at/i.test(s));
        const id = params[params.length - 1];
        const row = tables[table].find(r => String(r.id) === String(id));
        if (!row) return [];
        assignments.forEach((a, i) => {
          const col = a.split('=')[0].trim();
          row[col] = params[i];
        });
        row.updated_at = new Date();
        return [Object.assign({}, row)];
      }
      throw new Error('Fake SQL ko ye query nahi samajh aayi: ' + q);
    }
  };
  return sql;
}

(async () => {
  /* ---------- Backend selection: DATABASE_URL pehle ---------- */
  const savedDbUrl = process.env.DATABASE_URL;
  const savedBlob = process.env.BLOB_READ_WRITE_TOKEN;
  process.env.DATABASE_URL = 'postgres://fake';
  process.env.BLOB_READ_WRITE_TOKEN = 'fake-token';
  assert.strictEqual(db.usingPostgres(), true,
    'DATABASE_URL set ho to Postgres, Blob token ho tab bhi');
  assert.strictEqual(db.usingBlob(), false,
    'DATABASE_URL ke hote Blob backend nahi chalega');
  delete process.env.DATABASE_URL;
  assert.strictEqual(db.usingPostgres(), false);
  assert.strictEqual(db.usingBlob(), true,
    'DATABASE_URL na ho to Blob fallback');
  delete process.env.BLOB_READ_WRITE_TOKEN;
  assert.strictEqual(db.usingBlob(), false);
  if (savedDbUrl !== undefined) process.env.DATABASE_URL = savedDbUrl;
  if (savedBlob !== undefined) process.env.BLOB_READ_WRITE_TOKEN = savedBlob;

  /* ---------- Fresh database: zero trips, 8 seed driver ---------- */
  const fake = makeFakeSql();
  const backend = db.createPgBackend(() => fake);

  let trips = await backend.list();
  assert.strictEqual(trips.length, 0,
    'fresh Postgres par zero trips, trip seed band hai');
  assert.strictEqual(fake.tables.trips.length, 0, 'seed trip insert nahi hua');

  let drivers = await backend.listDrivers();
  assert.strictEqual(drivers.length, 8, 'khaali table par 8 seed driver');
  assert.deepStrictEqual(drivers.map(d => d.name),
    ['Deepak', 'Mahendra', 'Mishra ji', 'Padmanabh', 'Prince',
     'Ravi ji', 'Shyam', 'Vishnu'], 'naam ke order me, Ravi ji samet');
  const ravi = drivers.find(d => d.name === 'Ravi ji');
  assert.strictEqual(ravi.contact, '9326571504');
  assert.strictEqual(ravi.car, 'MH48 DC 5320');
  assert.ok(drivers.every(d => d.active === true));

  /* Dusra instance (naya server) dobara seed nahi karta */
  const backend2 = db.createPgBackend(() => fake);
  drivers = await backend2.listDrivers();
  assert.strictEqual(drivers.length, 8, 'dobara driver seed nahi');
  trips = await backend2.list();
  assert.strictEqual(trips.length, 0, 'dusre instance par bhi zero trips');

  /* ---------- Trip add / dedupe / status flow ---------- */
  let result = await backend.insertMany([{
    guest_name: 'Test Guest', contact: '9000000000', adults: 2, children: 1,
    pickup: 'Resort', drop_location: 'Pune', date: '2026-12-14',
    time: '10:00', train_time: '', driver: '', driver_contact: '', car: '',
    status: 'not_assigned', notes: ''
  }]);
  assert.strictEqual(result.trips.length, 1);
  assert.strictEqual(result.duplicateCount, 0);
  const tripId = result.trips[0].id;
  assert.ok(tripId, 'SERIAL id mila');
  assert.strictEqual(result.trips[0].status, 'not_assigned');

  /* Wahi number, dusri date/time: duplicate, save nahi */
  result = await backend.insertMany([{
    guest_name: 'Test Guest Copy', contact: '+91 90000 00000', adults: 1,
    children: 0, pickup: 'Pune', drop_location: 'Resort',
    date: '2026-12-15', time: '12:00', train_time: '', driver: '',
    driver_contact: '', car: '', status: 'not_assigned', notes: ''
  }]);
  assert.strictEqual(result.trips.length, 0, 'same number dobara save nahi');
  assert.strictEqual(result.duplicateCount, 1);
  assert.strictEqual(fake.tables.trips.length, 1);

  /* Driver assign -> status khud assigned, driver_contact save */
  let updated = await backend.update(tripId, {
    driver: 'Ravi ji', driver_contact: '9326571504', car: 'MH48 DC 5320'
  });
  assert.strictEqual(updated.status, 'assigned', 'driver milte hi assigned');
  assert.strictEqual(updated.driver_contact, '9326571504');
  assert.strictEqual(updated.car, 'MH48 DC 5320');
  assert.strictEqual(updated.guest_name, 'Test Guest', 'merge me baaki fields bache');

  /* Status aage badhta hai, driver dobara assign se peeche nahi jata */
  updated = await backend.update(tripId, { status: 'en_route' });
  assert.strictEqual(updated.status, 'en_route');
  updated = await backend.update(tripId, { driver: 'Shyam' });
  assert.strictEqual(updated.status, 'en_route', 'status peeche nahi gaya');
  updated = await backend.update(tripId, { status: 'picked_up' });
  assert.strictEqual(updated.status, 'picked_up');
  updated = await backend.update(tripId, { status: 'done' });
  assert.strictEqual(updated.status, 'done');

  /* Date filter + list cache se turant updated */
  trips = await backend.list('2026-12-14');
  assert.strictEqual(trips.length, 1);
  assert.strictEqual(trips[0].status, 'done', 'write ke baad list updated hai');
  trips = await backend.list('2026-12-15');
  assert.strictEqual(trips.length, 0);

  /* Update me dusri trip wala number: 409 reject, kuch save nahi */
  result = await backend.insertMany([{
    guest_name: 'Dusra Guest', contact: '9000000009', adults: 1, children: 0,
    pickup: 'Resort', drop_location: 'Thane', date: '2026-12-14',
    time: '11:00', train_time: '', driver: '', driver_contact: '', car: '',
    status: 'not_assigned', notes: ''
  }]);
  const dusraId = result.trips[0].id;
  await assert.rejects(
    backend.update(dusraId, { contact: '9000000000' }),
    err => err.code === 'DUPLICATE_PHONE' && err.statusCode === 409,
    'dusri trip wala number update par reject');
  trips = await backend.list();
  assert.strictEqual(
    trips.find(t => String(t.id) === String(dusraId)).contact, '9000000009',
    'reject hue update se number nahi badla');

  /* Jo trip hai hi nahi uska update null */
  assert.strictEqual(await backend.update(99999, { driver: 'X' }), null);

  /* ---------- Driver add / dedupe / edit / deactivate ---------- */
  let dResult = await backend.insertDriver({
    name: 'Ramesh', contact: '9000000021', alt_contact: '', car: '7777 Innova'
  });
  assert.strictEqual(dResult.duplicate, false);
  const rameshId = dResult.driver.id;
  drivers = await backend.listDrivers();
  assert.strictEqual(drivers.length, 9, 'naya driver list me turant dikha');

  dResult = await backend.insertDriver({
    name: 'Ravi Copy', contact: '+91 93265 71504', car: 'Dusri Car'
  });
  assert.strictEqual(dResult.duplicate, true, 'Ravi ji ka number duplicate');
  assert.strictEqual(dResult.existingName, 'Ravi ji');
  assert.strictEqual(fake.tables.drivers.length, 9, 'duplicate save nahi hua');

  let dUpdated = await backend.updateDriver(rameshId, { car: '8888 Crysta' });
  assert.strictEqual(dUpdated.car, '8888 Crysta');
  await assert.rejects(
    backend.updateDriver(rameshId, { contact: '9326571504' }),
    err => err.code === 'DUPLICATE_DRIVER_PHONE' && err.statusCode === 409,
    'edit par dusre driver ka number reject');
  dUpdated = await backend.updateDriver(rameshId, { active: false });
  assert.strictEqual(dUpdated.active, false);
  drivers = await backend.listDrivers();
  assert.strictEqual(drivers.length, 9, 'deactivate par record delete nahi hua');
  assert.strictEqual(await backend.updateDriver(99999, { car: 'X' }), null);

  /* ---------- Cache TTL: dusre instance ka write TTL ke baad ---------- */
  const fakeT = makeFakeSql();
  const backendT = db.createPgBackend(() => fakeT, { cacheTtlMs: 30 });
  trips = await backendT.list();
  assert.strictEqual(trips.length, 0);
  const other = db.createPgBackend(() => fakeT);
  await other.insertMany([{
    guest_name: 'Dusra Instance Guest', contact: '9400000002', adults: 1,
    children: 0, pickup: 'Resort', drop_location: 'Thane',
    date: '2026-12-14', time: '18:00', train_time: '', driver: '',
    driver_contact: '', car: '', status: 'not_assigned', notes: ''
  }]);
  trips = await backendT.list();
  assert.strictEqual(trips.length, 0,
    'TTL ke andar dusre instance ka write abhi cache me nahi');
  await new Promise(r => setTimeout(r, 50));
  trips = await backendT.list();
  assert.strictEqual(trips.length, 1,
    'TTL ke baad fresh SELECT se dusre instance ki trip dikhi');

  /* ---------- Setup fail ho to agli request dobara try karti hai ---------- */
  const fakeF = makeFakeSql();
  fakeF.failNextCreate();
  const backendF = db.createPgBackend(() => fakeF);
  await assert.rejects(backendF.list(), /fake DB band hai/,
    'pehli baar setup fail');
  trips = await backendF.list();
  assert.strictEqual(trips.length, 0,
    'DB wapas aane par setup dobara chala, purani rejection par atka nahi');
  drivers = await backendF.listDrivers();
  assert.strictEqual(drivers.length, 8, 'retry par driver seed ho gaya');

  /* Delete kahin nahi hai */
  for (const key of Object.keys(backend)) {
    assert.ok(!/delete|remove|del/i.test(key), 'pg backend me delete nahi: ' + key);
  }

  console.log('postgres.test.js PASS — selection order, zero trip seed, 8 driver seed, dedupe/status/cache/setup-retry sahi hai');
})().catch(err => { console.error(err); process.exit(1); });
