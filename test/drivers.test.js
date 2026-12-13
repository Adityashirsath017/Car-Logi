'use strict';
/* Driver master list + WhatsApp share test.
 * Logic (pure), Blob backend (in-memory fake, asli Vercel Blob kabhi
 * call nahi hota), aur API (local JSON store par asli server). */
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const L = require('../public/logic');
const db = require('../lib/db');

/* ---------- Seed fleet exact ---------- */
assert.deepStrictEqual(
  db.SEED_DRIVERS.map(d => [d.name, d.contact, d.alt_contact, d.car]),
  [
    ['Shyam', '9004242744', '', '4025 Desire'],
    ['Vishnu', '9702266194', '', '1569 Desire'],
    ['Mahendra', '8369253742', '', 'MH47 BY 8541 Desire'],
    ['Padmanabh', '8828044401', '', '9199 Kia'],
    ['Mishra ji', '9322792271', '9137185453', 'MH01 AE 8396 Innova'],
    ['Deepak', '9967413262', '', 'MH47 BY 5657 Innova Crysta'],
    ['Prince', '7021003719', '', '9042 Tempo'],
    ['Ravi ji', '9326571504', '', 'MH48 DC 5320']
  ], 'owner ki fleet list exact seed hai (8 driver)');

/* ---------- Logic: sort / active / conflict ---------- */
const drivers = [
  { id: 1, name: 'Vishnu', contact: '9702266194', alt_contact: '', car: '1569 Desire', active: true },
  { id: 2, name: 'Mahendra', contact: '8369253742', alt_contact: '', car: 'MH47 BY 8541 Desire', active: true },
  { id: 3, name: 'Mishra ji', contact: '9322792271', alt_contact: '9137185453', car: 'MH01 AE 8396 Innova', active: true },
  { id: 4, name: 'Band Driver', contact: '9000000001', alt_contact: '', car: 'Purani Car', active: false }
];
assert.deepStrictEqual(L.sortDrivers(drivers).map(d => d.name),
  ['Band Driver', 'Mahendra', 'Mishra ji', 'Vishnu'], 'naam ke order me');
assert.deepStrictEqual(L.activeDrivers(drivers).map(d => d.name),
  ['Mahendra', 'Mishra ji', 'Vishnu'], 'inactive assign list me nahi');

/* Conflict: contact, alt_contact, +91 format, inactive bhi */
assert.strictEqual(
  L.findDriverConflict(drivers, '+91 83692 53742', '', null).name, 'Mahendra');
assert.strictEqual(
  L.findDriverConflict(drivers, '9111111111', '9137185453', null).name,
  'Mishra ji', 'alt number par bhi duplicate pakda');
assert.strictEqual(
  L.findDriverConflict(drivers, '9000000001', '', null).name, 'Band Driver',
  'inactive driver ka number bhi duplicate hai');
assert.strictEqual(
  L.findDriverConflict(drivers, '8369253742', '', 2), null,
  'apna number rakhna edit me chalega');
assert.strictEqual(L.findDriverConflict(drivers, '', '', null), null);

/* ---------- Logic: driver availability select ---------- */
const trips = [
  { id: 10, date: '2026-12-12', time: '20:30', driver: 'Mahendra', driver_contact: '8369253742', car: 'MH47 BY 8541 Desire', status: 'assigned' },
  { id: 11, date: '2026-12-12', time: '21:00', driver: '', driver_contact: '', car: '', status: 'not_assigned' },
  { id: 12, date: '2026-12-12', time: '18:00', driver: 'Vishnu', driver_contact: '', car: '', status: 'cancelled' }
];
/* Usi time par dusra guest: Mahendra shared (assign allowed) */
let avail = L.driverAvailability(drivers, trips,
  { id: 99, date: '2026-12-12', time: '20:30' });
assert.deepStrictEqual(avail.map(a => [a.driver.name, a.state]),
  [['Mahendra', 'shared'], ['Mishra ji', 'free'], ['Vishnu', 'free']],
  'shared/free sahi, inactive bahar, cancelled trip busy nahi karti');
/* 30 min baad: Mahendra busy (2 ghante window), phir bhi list me hai */
avail = L.driverAvailability(drivers, trips, trips[1]);
assert.strictEqual(avail.find(a => a.driver.name === 'Mahendra').state, 'busy');
assert.strictEqual(avail.find(a => a.driver.name === 'Vishnu').state, 'free');
/* Apni khud ki trip exclude hoti hai */
avail = L.driverAvailability(drivers, trips, trips[0]);
assert.strictEqual(avail.find(a => a.driver.name === 'Mahendra').state, 'free',
  'apni trip par khud busy nahi');

/* ---------- Logic: master match / apply (parser bonus) ---------- */
assert.strictEqual(
  L.matchMasterDriver(drivers, { driver: 'mahendra' }).name, 'Mahendra',
  'naam se match, case farak nahi');
assert.strictEqual(
  L.matchMasterDriver(drivers, { driver_contact: '+91 91371 85453' }).name,
  'Mishra ji', 'alt number se match');
assert.strictEqual(
  L.matchMasterDriver(drivers, { driver: 'Band Driver' }), null,
  'inactive driver match nahi hota');
let enriched = L.applyMasterDriver(
  { guest_name: 'Rakesh jain', driver: 'Mahendra', driver_contact: '', car: '' },
  drivers);
assert.strictEqual(enriched.driver_contact, '8369253742');
assert.strictEqual(enriched.car, 'MH47 BY 8541 Desire');
enriched = L.applyMasterDriver(
  { driver: 'Mahendra', driver_contact: '8369253742', car: 'Dusri Car' },
  drivers);
assert.strictEqual(enriched.car, 'Dusri Car',
  'text me likhi car overwrite nahi hoti');

/* ---------- Logic: WhatsApp share message ---------- */
const trip = {
  guest_name: 'Pushpak ji', contact: '+919036255910', adults: 2, children: 2,
  pickup: 'Resort', drop_location: 'Lonavala', date: '2026-12-12',
  time: '21:00', train_time: '22:30', driver: 'Mahendra',
  driver_contact: '8369253742', car: 'MH47 BY 8541 Desire'
};
/* WhatsApp message simple English me jata hai, Hinglish nahi */
const driverMsg = L.buildDriverMessage(trip);
assert.ok(driverMsg.includes('Hello Mahendra ji, you have a trip.'));
assert.ok(driverMsg.includes('Guest: Pushpak ji'));
assert.ok(driverMsg.includes('Mobile: +919036255910'));
assert.ok(driverMsg.includes('Pickup: Resort'));
assert.ok(driverMsg.includes('Drop: Lonavala'));
assert.ok(driverMsg.includes('Date/Time: 12 Dec 2026, 9:00 PM'));
assert.ok(driverMsg.includes('Passengers: 2 Adults, 2 Children'));
assert.ok(driverMsg.includes('Train: 10:30 PM'));
assert.ok(driverMsg.includes('Car: MH47 BY 8541 Desire'));
assert.ok(driverMsg.includes('Please reach on time.'));

const customerMsg = L.buildCustomerMessage(trip);
assert.ok(customerMsg.includes('Hello Pushpak ji, your car is booked.'));
assert.ok(customerMsg.includes('Driver: Mahendra'));
assert.ok(customerMsg.includes('Driver Mobile: 8369253742'));
assert.ok(customerMsg.includes('Car No: MH47 BY 8541 Desire'));
assert.ok(customerMsg.includes('Pickup: Resort'));
assert.ok(customerMsg.includes('Date/Time: 12 Dec 2026, 9:00 PM'));
assert.ok(customerMsg.includes('Drop: Lonavala'));
assert.ok(customerMsg.includes('Please call the driver if you need anything.'));

/* Purane Hinglish phrase message me kahin nahi bache */
for (const msg of [driverMsg, customerMsg]) {
  assert.ok(!msg.includes('ek trip hai'), 'Hinglish gaya: ek trip hai');
  assert.ok(!msg.includes('aapki car book ho gayi hai'),
    'Hinglish gaya: aapki car book ho gayi hai');
  assert.ok(!msg.includes('Kripya'), 'Hinglish gaya: Kripya');
  assert.ok(!msg.includes('Namaste'), 'Hinglish gaya: Namaste');
  assert.ok(!msg.includes('Bacche'), 'Hinglish gaya: Bacche');
  assert.ok(!msg.includes('ji ji'), 'double ji nahi');
}

/* Khaali field wali line message me nahi aati */
const sparse = L.buildDriverMessage({
  guest_name: 'Shripal', contact: '9724032915', adults: 2, children: 0,
  pickup: '', drop_location: 'Lonavala', date: '2026-12-13', time: '09:00',
  train_time: '', driver: '', driver_contact: '', car: ''
});
assert.ok(!sparse.includes('Pickup:'), 'khaali pickup line nahi');
assert.ok(!sparse.includes('Train:'), 'khaali train line nahi');
assert.ok(!sparse.includes('Car:'), 'khaali car line nahi');
assert.ok(sparse.includes('Passengers: 2 Adults'));
assert.ok(!sparse.includes('Children'));
assert.ok(sparse.startsWith('Hello ji, you have a trip.'),
  'driver naam na ho to bhi English greeting');

/* Number normalization + wa.me URL encoding */
assert.strictEqual(L.waNumber('8369253742'), '918369253742');
assert.strictEqual(L.waNumber('+91 83692 53742'), '918369253742');
assert.strictEqual(L.waNumber('08369253742'), '918369253742');
assert.strictEqual(L.waNumber('12345'), null, 'galat number par null');
assert.strictEqual(L.waNumber(''), null);
const link = L.waLink('+91 83692 53742', 'Hello ji, you have a trip.\nGuest: A & B');
assert.strictEqual(link,
  'https://wa.me/918369253742?text=' +
  'Hello%20ji%2C%20you%20have%20a%20trip.%0AGuest%3A%20A%20%26%20B',
  'wa.me link sahi encode hua (newline, space, special char)');
assert.strictEqual(L.waLink('123', 'hi'), null);

/* ---------- Blob backend: seed / dedupe / edit / deactivate ---------- */
function makeFakeBlobClient() {
  const store = new Map();
  return {
    store,
    async put(pathname, body, options) {
      if (store.has(pathname) && !options.allowOverwrite) {
        throw new Error('Blob already exists: ' + pathname);
      }
      store.set(pathname, { content: String(body), options });
      return { pathname };
    },
    async list(options = {}) {
      const prefix = options.prefix || '';
      const all = [...store.keys()].filter(p => p.startsWith(prefix)).sort();
      const limit = Math.min(options.limit || 1000, 2);
      const start = options.cursor ? parseInt(options.cursor, 10) : 0;
      const page = all.slice(start, start + limit);
      const hasMore = start + limit < all.length;
      return {
        blobs: page.map(pathname => ({ pathname })),
        cursor: hasMore ? String(start + limit) : undefined,
        hasMore
      };
    },
    async get(pathname) {
      const entry = store.get(pathname);
      if (!entry) return null;
      return { statusCode: 200, stream: new Response(entry.content).body };
    }
  };
}

(async () => {
  const fake = makeFakeBlobClient();
  const backend = db.createBlobBackend(fake);

  /* Seed: khaali store par 8 fleet driver, naam ke order me */
  let list = await backend.listDrivers();
  assert.strictEqual(list.length, 8, 'khaali list par 8 seed driver');
  assert.deepStrictEqual(list.map(d => d.name),
    ['Deepak', 'Mahendra', 'Mishra ji', 'Padmanabh', 'Prince', 'Ravi ji', 'Shyam', 'Vishnu']);
  const mishra = list.find(d => d.name === 'Mishra ji');
  assert.strictEqual(mishra.alt_contact, '9137185453');
  assert.strictEqual(mishra.car, 'MH01 AE 8396 Innova');
  assert.ok(list.every(d => d.active === true));
  for (const pathname of fake.store.keys()) {
    assert.ok(pathname.startsWith('drivers/') && pathname.endsWith('.json'),
      pathname);
  }

  /* Dusra instance dobara seed nahi karta */
  const backend2 = db.createBlobBackend(fake);
  list = await backend2.listDrivers();
  assert.strictEqual(list.length, 8, 'dobara seed nahi');

  /* Add naya driver */
  let result = await backend.insertDriver({
    name: 'Ramesh', contact: '9000000021', alt_contact: '', car: '7777 Innova'
  });
  assert.strictEqual(result.duplicate, false);
  assert.ok(result.driver.id);
  list = await backend.listDrivers();
  assert.strictEqual(list.length, 9, 'naya driver list me turant dikha');

  /* Duplicate: wahi number (+91 format) save nahi hota */
  result = await backend.insertDriver({
    name: 'Mahendra Copy', contact: '+91 83692 53742', car: 'Dusri Car'
  });
  assert.strictEqual(result.duplicate, true);
  assert.strictEqual(result.existingName, 'Mahendra');
  /* Duplicate alt number se bhi */
  result = await backend.insertDriver({
    name: 'Koi Aur', contact: '9137185453', car: ''
  });
  assert.strictEqual(result.duplicate, true);
  assert.strictEqual(result.existingName, 'Mishra ji');
  list = await backend.listDrivers();
  assert.strictEqual(list.length, 9, 'duplicate save nahi hua');

  /* Edit: car badlo, apna number rakho — chalega */
  const mahendra = list.find(d => d.name === 'Mahendra');
  let updated = await backend.updateDriver(mahendra.id,
    { car: 'MH47 BY 8541 Desire', contact: '8369253742' });
  assert.strictEqual(updated.car, 'MH47 BY 8541 Desire');

  /* Edit conflict: dusre driver wala number lagaya to 409 reject */
  await assert.rejects(
    backend.updateDriver(mahendra.id, { contact: '9004242744' }),
    err => err.code === 'DUPLICATE_DRIVER_PHONE' && err.statusCode === 409,
    'edit par dusre ka number reject');

  /* Deactivate: assign list se bahar, management list me maujood */
  updated = await backend.updateDriver(mahendra.id, { active: false });
  assert.strictEqual(updated.active, false);
  list = await backend.listDrivers();
  assert.strictEqual(list.length, 9, 'record delete nahi hua');
  assert.ok(!L.activeDrivers(list).some(d => d.name === 'Mahendra'),
    'inactive driver assign list me nahi');
  assert.ok(!L.driverAvailability(list, [], { date: '2026-12-12', time: '20:30' })
    .some(a => a.driver.name === 'Mahendra'));
  /* Reactivate */
  updated = await backend.updateDriver(mahendra.id, { active: true });
  assert.strictEqual(updated.active, true);

  /* ---------- API: local server par drivers endpoint ---------- */
  const store = path.join(os.tmpdir(), 'gcl-drivers-test-' + Date.now() + '.json');
  const PORT = 3458;
  const base = `http://localhost:${PORT}`;
  async function req(method, body) {
    const res = await fetch(base + '/api/drivers', {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  }
  const env = { ...process.env, PORT: String(PORT), LOCAL_STORE_PATH: store };
  delete env.DATABASE_URL;
  delete env.BLOB_READ_WRITE_TOKEN;
  const server = spawn('node', ['server.js'],
    { cwd: path.join(__dirname, '..'), env });
  try {
    await new Promise(r => setTimeout(r, 800));

    let r = await req('GET');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.drivers.length, 8, 'API par 8 seed driver');
    assert.strictEqual(r.data.drivers[0].name, 'Deepak', 'naam ke order me');

    r = await req('POST', { driver: { name: 'Ramesh', contact: '9000000021', car: '7777 Innova' } });
    assert.strictEqual(r.status, 201);
    const rameshId = r.data.driver.id;

    r = await req('POST', { driver: { name: 'Copy', contact: '+919000000021', car: '' } });
    assert.strictEqual(r.status, 200, 'duplicate par 200 + report');
    assert.strictEqual(r.data.duplicate, true);
    assert.strictEqual(r.data.existingName, 'Ramesh');

    r = await req('PUT', { id: rameshId, car: '8888 Crysta' });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.driver.car, '8888 Crysta');

    r = await req('PUT', { id: rameshId, contact: '8369253742' });
    assert.strictEqual(r.status, 409, 'dusre driver ka number edit par reject');

    r = await req('PUT', { id: rameshId, active: false });
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.data.driver.active, false);

    r = await req('GET');
    assert.strictEqual(r.data.drivers.length, 9,
      'deactivate ke baad bhi record list me hai');

    r = await req('DELETE');
    assert.strictEqual(r.status, 405, 'DELETE band hai');
  } finally {
    server.kill();
    try { fs.unlinkSync(store); } catch (e) { /* saaf ho gaya */ }
  }

  console.log('drivers.test.js PASS — seed/add/dedupe/edit/deactivate, availability select, WhatsApp message + wa.me link sahi hai');
})().catch(err => {
  console.error(err);
  process.exit(1);
});
