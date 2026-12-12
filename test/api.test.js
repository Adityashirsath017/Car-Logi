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
  return { status: res.status, data: await res.json().catch(() => ({})) };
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
    assert.strictEqual(r.data.trips.length, 3, '12 Dec par 3 seed trips');
    assert.deepStrictEqual(r.data.trips.map(t => t.time), ['20:30', '21:00', '22:30']);
    r = await req('GET');
    assert.strictEqual(r.data.trips.length, 4, 'kul 4 seed trips');

    // Add
    r = await req('POST', { trip: { guest_name: 'Test Guest', contact: '9000000000',
      adults: 2, children: 0, pickup: 'Resort', drop_location: 'Pune',
      date: '2026-12-12', time: '18:45', train_time: '', driver: '', car: '',
      status: 'Not assigned', notes: '' } });
    assert.strictEqual(r.status, 201);
    const newId = r.data.trips[0].id;

    // Assign driver -> status khud Assigned
    r = await req('PUT', { id: newId, driver: 'Ramesh', car: 'Innova' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.trip.status, 'Assigned');
    assert.strictEqual(r.data.trip.driver, 'Ramesh');

    // Done + undo (status wapas)
    r = await req('PUT', { id: newId, status: 'Done' });
    assert.strictEqual(r.data.trip.status, 'Done');
    r = await req('PUT', { id: newId, status: 'Assigned' });
    assert.strictEqual(r.data.trip.status, 'Assigned');

    // DELETE allowed nahi hai, record bacha rehta hai
    r = await req('DELETE', { id: newId });
    assert.strictEqual(r.status, 405, 'DELETE par 405 aana chahiye');
    r = await req('GET');
    assert.strictEqual(r.data.trips.length, 5, 'delete ke baad bhi record hai');

    console.log('api.test.js PASS — list/add/update sahi, DELETE band hai');
  } finally {
    server.kill();
    try { fs.unlinkSync(store); } catch (e) {}
  }
})().catch(err => { console.error(err); process.exit(1); });
