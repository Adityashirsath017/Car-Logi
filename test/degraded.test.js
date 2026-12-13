'use strict';
/* Degraded fallback test: Blob band ho to snapshot + degraded flag,
 * writes DB_DEGRADED, cooldown me inner dobara try nahi hota,
 * cooldown ke baad recovery, duplicate error passthrough. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const db = require('../lib/db');
const TripLogic = require('../public/logic');

(async () => {
  /* Snapshot shapes */
  const trips = db.snapshotTrips();
  assert.strictEqual(trips.length, 9, 'snapshot me 9 trips');
  assert.strictEqual(db.snapshotTrips('2026-12-13').length, 3,
    '13 Dec par 3 snapshot trips');
  assert.strictEqual(trips[0].guest_name, 'Rakesh Jain');
  assert.strictEqual(trips[0].status, 'done');
  for (const t of trips) {
    for (const f of ['guest_name', 'contact', 'adults', 'children', 'pickup',
      'drop_location', 'date', 'time', 'train_time', 'driver',
      'driver_contact', 'car', 'status', 'notes']) {
      assert.ok(f in t, 'trip field hai: ' + f);
    }
    assert.strictEqual(TripLogic.statusKey(t.status), t.status,
      'status canonical hai');
  }
  const drivers = db.snapshotDrivers();
  assert.strictEqual(drivers.length, 8, 'snapshot me 8 drivers');
  assert.ok(drivers.some(d => d.name === 'Ravi ji' &&
    d.contact === '9326571504'), 'Ravi ji snapshot me hai');
  assert.ok(drivers.some(d => d.name === 'Mishra ji' &&
    d.alt_contact === '9137185453'), 'Mishra ji alt number hai');

  /* Phone-only duplicate snapshot ke against bhi lagta hai */
  const part = TripLogic.partitionDuplicates(trips,
    [{ guest_name: 'Copy', contact: '+91 99749 63365', status: 'not_assigned' }]);
  assert.strictEqual(part.fresh.length, 0, 'snapshot number duplicate hai');
  assert.strictEqual(part.duplicates[0].existingName, 'Magraj ji');

  /* Band backend: GET snapshot + degraded, 500 nahi */
  let now = 1000000;
  let innerCalls = 0;
  let innerDown = true;
  const inner = {
    async list() {
      innerCalls++;
      if (innerDown) throw new Error('BlobError: 403 Forbidden');
      return [{ id: 'real-1', guest_name: 'Real', date: '2026-12-14',
        time: '10:00', status: 'not_assigned' }];
    },
    async listDrivers() {
      innerCalls++;
      if (innerDown) throw new Error('BlobError: 403 Forbidden');
      return [{ id: 'real-d1', name: 'Real Driver', contact: '9000000001',
        alt_contact: '', car: 'Car', active: true }];
    },
    async insertMany() {
      innerCalls++;
      if (innerDown) throw new Error('BlobError: 403 Forbidden');
      return { trips: [], duplicates: [], duplicateCount: 0 };
    },
    async update() {
      innerCalls++;
      const err = new Error('Ye number pehle se save hai');
      err.code = 'DUPLICATE_PHONE';
      throw err;
    },
    async insertDriver() { innerCalls++; throw new Error('down'); },
    async updateDriver() { innerCalls++; throw new Error('down'); }
  };
  const fb = db.createDegradedFallback(inner,
    { cooldownMs: 600000, nowFn: () => now });

  let r = await fb.listResult();
  assert.strictEqual(r.degraded, true, 'degraded flag hai');
  assert.strictEqual(r.trips.length, 9, 'snapshot trips mili');
  assert.strictEqual(innerCalls, 1, 'inner ek baar try hua');

  /* Cooldown: inner dobara try nahi, snapshot hi milta hai */
  r = await fb.listResult('2026-12-12');
  assert.strictEqual(r.degraded, true);
  assert.strictEqual(r.trips.length, 6, '12 Dec snapshot 6 trips');
  const rd = await fb.listDriversResult();
  assert.strictEqual(rd.degraded, true);
  assert.strictEqual(rd.drivers.length, 8, 'snapshot drivers mile');
  assert.strictEqual(innerCalls, 1, 'cooldown me inner try nahi hua');

  /* Write degraded me DB_DEGRADED, inner try nahi */
  await assert.rejects(() => fb.insertMany([{ guest_name: 'X' }]),
    err => err.code === 'DB_DEGRADED' && err.statusCode === 503);
  assert.strictEqual(innerCalls, 1, 'write par bhi inner try nahi hua');

  /* Cooldown khatm, backend wapas: asli data, degraded band */
  now += 600001;
  innerDown = false;
  r = await fb.listResult();
  assert.strictEqual(r.degraded, false, 'recovery par degraded band');
  assert.strictEqual(r.trips[0].id, 'real-1', 'asli data wapas');
  const rd2 = await fb.listDriversResult();
  assert.strictEqual(rd2.degraded, false);
  assert.strictEqual(rd2.drivers[0].id, 'real-d1');

  /* Duplicate error degraded nahi banta, seedha passthrough */
  await assert.rejects(() => fb.update('real-1', { contact: '9000000000' }),
    err => err.code === 'DUPLICATE_PHONE');

  /* UI static checks: banner, overlay, 120s refresh, delete nahi */
  const html = fs.readFileSync(
    path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.ok(html.includes('Database abhi band hai'),
    'degraded banner Hinglish me hai');
  assert.ok(html.includes('gcl-overlay-v1'), 'localStorage overlay hai');
  assert.ok(html.includes('}, 120000);'), 'auto-refresh 120 second hai');
  assert.ok(!html.includes("api('DELETE'"), 'delete call nahi hai');

  console.log('degraded.test.js: sab pass ✓');
})().catch(err => { console.error(err); process.exit(1); });
