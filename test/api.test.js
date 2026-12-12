'use strict';
/* End-to-end API test against the local JSON fallback store. */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const store = path.join(os.tmpdir(), 'gcl-test-' + Date.now() + '.json');
const PORT = 3457;
const base = `http://localhost:${PORT}`;

async function req(method, body, qs = '') {
  const res = await fetch(base + '/api/trips' + qs, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: res.status, headers: res.headers,
           data: await res.json().catch(() => ({})) };
}

(async () => {
  const env = { ...process.env, PORT: String(PORT), LOCAL_STORE_PATH: store };
  delete env.DATABASE_URL;
  delete env.BLOB_READ_WRITE_TOKEN;
  const server = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env });
  try {
    await new Promise(r => setTimeout(r, 800));

    // Seed: khaali store par 4 trips, time order me
    let r = await req('GET', null, '?date=2026-12-12');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.headers.get('cache-control'), 'no-store',
      'status rang atke nahi, list cache nahi honi chahiye');
    assert.strictEqual(r.data.trips.length, 3, '12 Dec par 3 seed trips');
    assert.deepStrictEqual(r.data.trips.map(t => t.time), ['20:30', '21:00', '22:30']);
    r = await req('GET');
    assert.strictEqual(r.data.trips.length, 4, 'kul 4 seed trips');

    // Add
    r = await req('POST', { trip: { guest_name: 'Test Guest', contact: '9000000000',
      adults: 2, children: 0, pickup: 'Resort', drop_location: 'Pune',
      date: '2026-12-12', time: '18:45', train_time: '', driver: 'Mahendra',
      driver_contact: '8369253742', car: 'MH47 BY 8541 Desire',
      status: 'assigned', notes: '' } });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.data.trips[0].driver, 'Mahendra');
    assert.strictEqual(r.data.trips[0].driver_contact, '8369253742',
      'API se driver_contact save hua');
    assert.strictEqual(r.data.trips[0].car, 'MH47 BY 8541 Desire');
    const newId = r.data.trips[0].id;

    // Assign driver -> status khud Assigned, driver_contact bhi update
    r = await req('PUT', { id: newId, driver: 'Ramesh',
      driver_contact: '9000000021', car: 'Innova' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.trip.status, 'assigned');
    assert.strictEqual(r.data.trip.driver, 'Ramesh');
    assert.strictEqual(r.data.trip.driver_contact, '9000000021');

    // Status progression: assigned -> en_route -> picked_up -> done.
    // Beech me driver assign karne se status peeche nahi jata.
    r = await req('PUT', { id: newId, status: 'en_route' });
    assert.strictEqual(r.data.trip.status, 'en_route');
    r = await req('PUT', { id: newId, driver: 'Suresh' });
    assert.strictEqual(r.data.trip.status, 'en_route', 'status peeche nahi gaya');
    r = await req('PUT', { id: newId, status: 'picked_up' });
    assert.strictEqual(r.data.trip.status, 'picked_up');
    r = await req('PUT', { id: newId, status: 'done' });
    assert.strictEqual(r.data.trip.status, 'done');
    // Done undo (status wapas assigned)
    r = await req('PUT', { id: newId, status: 'assigned' });
    assert.strictEqual(r.data.trip.status, 'assigned');

    // Duplicate: seed trip ki copy (+91 number) save nahi hoti, 200 + report
    r = await req('POST', { trip: { guest_name: 'Magraj ji',
      contact: '+91 99749 63365', adults: 1, children: 0, pickup: 'Resort',
      drop_location: 'Panvel', date: '2026-12-12', time: '20:30',
      train_time: '', driver: '', car: '', status: 'not_assigned', notes: '' } });
    assert.strictEqual(r.status, 200, 'sab duplicate par 200');
    assert.strictEqual(r.data.trips.length, 0);
    assert.strictEqual(r.data.duplicateCount, 1);
    assert.ok(r.data.message.includes(
      'Ye number pehle se save hai (Magraj ji), duplicate save nahi kiya'));
    r = await req('GET');
    assert.strictEqual(r.data.trips.length, 5, 'duplicate se count nahi badha');

    // Bulk: same number ki do copies (dusri date/time wali bhi) duplicate,
    // sirf naya number save hoga
    r = await req('POST', { trips: [
      { guest_name: 'Magraj ji', contact: '919974963365', adults: 1, children: 0,
        pickup: 'Resort', drop_location: 'Panvel', date: '2026-12-12',
        time: '20:30', train_time: '', driver: '', car: '',
        status: 'not_assigned', notes: '' },
      { guest_name: 'Magraj ji', contact: '9974963365', adults: 1, children: 0,
        pickup: 'Panvel', drop_location: 'Resort', date: '2026-12-13',
        time: '23:30', train_time: '', driver: '', car: '',
        status: 'not_assigned', notes: '' },
      { guest_name: 'Naya Guest', contact: '9000000007', adults: 1, children: 0,
        pickup: 'Resort', drop_location: 'Pune', date: '2026-12-13',
        time: '23:30', train_time: '', driver: '', car: '',
        status: 'not_assigned', notes: '' }
    ] });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.data.trips.length, 1, 'sirf naya number save hua');
    assert.strictEqual(r.data.trips[0].guest_name, 'Naya Guest');
    assert.strictEqual(r.data.duplicateCount, 2,
      'same number alag date/time par bhi duplicate');

    // Alag guest, same time/train/route/car: dono save hote hain
    r = await req('POST', { trips: [1, 2].map(i => ({
      guest_name: 'Shared Guest ' + i, contact: '920000000' + i, adults: 1,
      children: 0, pickup: 'Resort', drop_location: 'Lonavala',
      date: '2026-12-12', time: '21:00', train_time: '22:30',
      driver: 'Ramesh', car: 'Innova', status: 'assigned', notes: ''
    })) });
    assert.strictEqual(r.status, 201);
    assert.strictEqual(r.data.trips.length, 2, 'dono shared guest save hue');
    assert.strictEqual(r.data.duplicateCount, 0);

    // Update me dusri trip wala number lagana 409 se reject, kuch save nahi.
    // Apna number +91 format me rakhna chalta hai.
    r = await req('PUT', { id: newId, contact: '+91 99749 63365' });
    assert.strictEqual(r.status, 409, 'dusra number update par reject');
    assert.ok(r.data.error.includes(
      'Ye number pehle se save hai (Magraj ji), duplicate save nahi kiya'));
    r = await req('GET');
    assert.strictEqual(
      r.data.trips.find(t => String(t.id) === String(newId)).contact,
      '9000000000', 'reject hue update se number nahi badla');
    r = await req('PUT', { id: newId, contact: '+91 90000 00000' });
    assert.strictEqual(r.status, 200, 'apna number rakhna chalta hai');
    assert.strictEqual(r.data.trip.contact, '+91 90000 00000');

    // Cancelled-only number dobara book ho sakta hai
    r = await req('POST', { trip: { guest_name: 'Cancel Guest',
      contact: '9300000001', adults: 1, children: 0, pickup: 'Resort',
      drop_location: 'Pune', date: '2026-12-16', time: '09:00',
      train_time: '', driver: '', car: '', status: 'cancelled', notes: '' } });
    assert.strictEqual(r.status, 201);
    const cancelledId = r.data.trips[0].id;
    r = await req('POST', { trip: { guest_name: 'Cancel Guest',
      contact: '+91 93000 00001', adults: 1, children: 0, pickup: 'Resort',
      drop_location: 'Pune', date: '2026-12-17', time: '11:00',
      train_time: '', driver: '', car: '', status: 'not_assigned', notes: '' } });
    assert.strictEqual(r.status, 201, 'cancelled-only number re-book hua');
    assert.strictEqual(r.data.duplicateCount, 0);
    // Purani cancelled ko active karna ab duplicate hoga
    r = await req('PUT', { id: cancelledId, status: 'not_assigned' });
    assert.strictEqual(r.status, 409);

    // DELETE allowed nahi hai, record bacha rehta hai
    r = await req('DELETE', { id: newId });
    assert.strictEqual(r.status, 405, 'DELETE par 405 aana chahiye');
    r = await req('GET');
    assert.strictEqual(r.data.trips.length, 10, 'delete ke baad bhi record hai');

    console.log('api.test.js PASS — list/add/dedupe/status/update sahi, DELETE band hai');
  } finally {
    server.kill();
    try { fs.unlinkSync(store); } catch (e) {}
  }
})().catch(err => { console.error(err); process.exit(1); });
