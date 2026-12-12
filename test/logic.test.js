'use strict';
const assert = require('assert');
const L = require('../public/logic');
const { availability } = L;

const trips = [
  { id: 1, date: '2026-12-12', time: '18:45', driver: 'Ramesh', car: 'Innova MH12AB1234', status: 'assigned' },
  { id: 2, date: '2026-12-12', time: '20:30', driver: '', car: '', status: 'not_assigned' },
  { id: 3, date: '2026-12-12', time: '21:00', driver: '', car: '', status: 'Not assigned' },
  { id: 4, date: '2026-12-13', time: '18:45', driver: 'Suresh', car: '', status: 'Assigned' },
  { id: 5, date: '2026-12-12', time: '19:00', driver: 'CancelledDriver', car: '', status: 'Cancelled' }
];

// 20:30 trip: Ramesh 18:45 wali trip se 105 min door -> busy (2 ghante ke andar)
let a = availability(trips, trips[1], 'driver');
assert.ok(a.busy.includes('Ramesh'), 'Ramesh 20:30 par busy');
assert.ok(!a.free.includes('Ramesh'));
// Suresh dusri date par hai -> free. Cancelled trip wala driver busy nahi.
assert.ok(a.free.includes('Suresh'));
assert.ok(a.free.includes('CancelledDriver'));

// 21:00 trip: Ramesh se 135 min door -> free
a = availability(trips, trips[2], 'driver');
assert.ok(a.free.includes('Ramesh'), 'Ramesh 21:00 par free');

// Car availability bhi waisa hi
a = availability(trips, trips[1], 'car');
assert.ok(a.busy.includes('Innova MH12AB1234'));
a = availability(trips, trips[2], 'car');
assert.ok(a.free.includes('Innova MH12AB1234'));

// Shared ride: dusra guest bilkul usi time par ho to wahi driver/car
// 'shared' hai (assign allowed), busy/free dono me nahi.
const sharedTarget = { id: 99, date: '2026-12-12', time: '18:45', driver: '', car: '' };
a = availability(trips, sharedTarget, 'driver');
assert.ok(a.shared.includes('Ramesh'), 'usi time par Ramesh shared');
assert.ok(!a.busy.includes('Ramesh') && !a.free.includes('Ramesh'));
a = availability(trips, sharedTarget, 'car');
assert.ok(a.shared.includes('Innova MH12AB1234'), 'usi time par car shared');

/* ---------- Sorting: date, phir time, stable tie-break ---------- */
const sorted = L.sortTrips([
  { id: 'b', date: '2026-12-12', time: '21:00', created_at: '2026-12-12T01:00:00Z' },
  { id: 'a', date: '2026-12-12', time: '9:00', created_at: '2026-12-12T02:00:00Z' },
  { id: 'c', date: '2026-12-13', time: '08:00', created_at: '2026-12-12T00:00:00Z' },
  { id: 'd', date: '2026-12-12', time: '21:00', created_at: '2026-12-12T00:30:00Z' }
]);
assert.deepStrictEqual(sorted.map(t => t.id), ['a', 'd', 'b', 'c'],
  'time sorting, same time par purani entry pehle');

/* ---------- Status: canonical, purane display values, transitions ---------- */
assert.strictEqual(L.statusKey('Not assigned'), 'not_assigned');
assert.strictEqual(L.statusKey('Assigned'), 'assigned');
assert.strictEqual(L.statusKey('Done'), 'done');
assert.strictEqual(L.statusKey('Cancelled'), 'cancelled');
assert.strictEqual(L.statusKey('en_route'), 'en_route');
assert.strictEqual(L.statusKey('picked_up'), 'picked_up');
assert.strictEqual(L.statusLabel('en_route'), 'Gadi nikli');
assert.strictEqual(L.statusLabel('picked_up'), 'Pickup ho gaya');
assert.strictEqual(L.statusLabel('done'), 'Complete');
assert.strictEqual(L.nextStatus('not_assigned'), 'en_route');
assert.strictEqual(L.nextStatus('assigned'), 'en_route');
assert.strictEqual(L.nextStatus('en_route'), 'picked_up');
assert.strictEqual(L.nextStatus('picked_up'), 'done');
assert.strictEqual(L.nextStatus('done'), null);
assert.strictEqual(L.nextStatus('cancelled'), null);
/* Driver assign sirf not_assigned ko assigned karta hai, peeche nahi */
assert.strictEqual(L.statusAfterDriverAssign('not_assigned', 'Ramesh'), 'assigned');
assert.strictEqual(L.statusAfterDriverAssign('en_route', 'Ramesh'), 'en_route');
assert.strictEqual(L.statusAfterDriverAssign('picked_up', 'Ramesh'), 'picked_up');
assert.strictEqual(L.statusAfterDriverAssign('done', 'Ramesh'), 'done');
assert.strictEqual(L.statusAfterDriverAssign('not_assigned', ''), 'not_assigned');

/* Dashboard par driver select section: assign ho gaya ho to hidden
 * (badalna Edit se), bina driver wali active trip par toggle button,
 * Complete/Cancelled par hidden */
assert.strictEqual(L.driverSelectMode({ status: 'assigned', driver: 'Padmanabh' }), 'hidden');
assert.strictEqual(L.driverSelectMode({ status: 'en_route', driver: 'Padmanabh' }), 'hidden');
assert.strictEqual(L.driverSelectMode({ status: 'picked_up', driver: 'Padmanabh' }), 'hidden');
assert.strictEqual(L.driverSelectMode({ status: 'not_assigned', driver: '' }), 'toggle');
assert.strictEqual(L.driverSelectMode({ status: 'not_assigned', driver: '   ' }), 'toggle');
assert.strictEqual(L.driverSelectMode({ status: 'not_assigned' }), 'toggle');
assert.strictEqual(L.driverSelectMode({ status: 'done', driver: 'Padmanabh' }), 'hidden');
assert.strictEqual(L.driverSelectMode({ status: 'done', driver: '' }), 'hidden');
assert.strictEqual(L.driverSelectMode({ status: 'cancelled', driver: '' }), 'hidden');
assert.strictEqual(L.driverSelectMode(null), 'hidden');

/* ---------- Duplicate detection ---------- */
assert.strictEqual(L.normalizePhone('+91 99749 63365'), '9974963365');
assert.strictEqual(L.normalizePhone('919974963365'), '9974963365');
assert.strictEqual(L.normalizePhone('9974963365'), '9974963365');
assert.strictEqual(L.normalizePhone('+91-90362-55910'), '9036255910');

const seed = { id: 'seed-1', guest_name: 'Magraj ji', contact: '9974963365',
  pickup: 'Resort', drop_location: 'Panvel', date: '2026-12-12',
  time: '20:30', status: 'not_assigned' };
/* Duplicate SIRF phone number se hai: same number (+91/spaces) ho to
 * date/time/naam/route kuch bhi ho, duplicate hai */
assert.ok(L.isDuplicateTrip(seed, { guest_name: 'Magraj Bhai',
  contact: '+91 99749 63365', pickup: 'Resort gate',
  drop_location: 'Panvel station', date: '2026-12-12', time: '20:30' }));
assert.ok(L.isDuplicateTrip(seed, { contact: '919974963365',
  pickup: 'Panvel', drop_location: 'Resort', date: '2026-12-12', time: '20:30' }));
/* Same number, dusra time ya dusri date bhi duplicate hai */
assert.ok(L.isDuplicateTrip(seed, { contact: '9974963365',
  pickup: 'Resort', drop_location: 'Panvel', date: '2026-12-12', time: '22:30' }));
assert.ok(L.isDuplicateTrip(seed, { contact: '9974963365',
  pickup: 'Resort', drop_location: 'Panvel', date: '2026-12-13', time: '20:30' }));
assert.strictEqual(L.duplicateKey(seed), '9974963365',
  'duplicate key sirf normalized phone number hai');
/* Alag guest (alag number) same time/train/route/car = duplicate nahi */
assert.ok(!L.isDuplicateTrip(seed, { guest_name: 'Dusra Guest',
  contact: '9886157221', pickup: 'Resort', drop_location: 'Panvel',
  date: '2026-12-12', time: '20:30', train_time: '22:30',
  driver: 'Ramesh', car: 'Innova' }));
/* Phone khaali = pehchan nahi, duplicate check nahi */
assert.ok(!L.isDuplicateTrip({ ...seed, contact: '' }, { ...seed, contact: '' }));
/* Cancelled trip ke against dobara booking duplicate nahi */
assert.ok(!L.isDuplicateTrip({ ...seed, status: 'cancelled' }, { ...seed }));

/* Bulk partition: ek duplicate + ek nayi + batch ke andar ki copy */
const part = L.partitionDuplicates([seed], [
  { guest_name: 'Magraj ji', contact: '+919974963365', pickup: 'Resort',
    drop_location: 'Panvel', date: '2026-12-12', time: '20:30' },
  { guest_name: 'Naya Guest', contact: '9000000001', pickup: 'Resort',
    drop_location: 'Pune', date: '2026-12-12', time: '19:00' },
  { guest_name: 'Naya Guest', contact: '+91 90000 00001', pickup: 'Resort',
    drop_location: 'Pune', date: '2026-12-13', time: '09:00' }
]);
assert.strictEqual(part.fresh.length, 1, 'sirf nayi trip fresh');
assert.strictEqual(part.duplicates.length, 2,
  'seed copy + batch me same number (alag date/time) duplicate');
assert.strictEqual(part.duplicates[0].existingId, 'seed-1');
assert.strictEqual(part.duplicates[0].existingName, 'Magraj ji');
/* Bulk me 3 alag guest, same time/train/route/car: teeno save honge */
const sharedBulk = L.partitionDuplicates([], [1, 2, 3].map(i => ({
  guest_name: 'Guest ' + i, contact: '900000000' + i, pickup: 'Resort',
  drop_location: 'Lonavala', date: '2026-12-12', time: '21:00',
  train_time: '22:30', driver: 'Ramesh', car: 'Innova'
})));
assert.strictEqual(sharedBulk.fresh.length, 3, 'teeno alag guest fresh');
assert.strictEqual(sharedBulk.duplicates.length, 0);
/* Cancelled status ke saath bheji gayi copy bhi duplicate hai,
 * kyunki existing trip non-cancelled hai */
assert.strictEqual(
  L.partitionDuplicates([seed], [{ ...seed, id: undefined, status: 'cancelled' }])
    .duplicates.length, 1);
/* Number sirf cancelled trip par ho to dobara booking fresh hai */
const rebook = L.partitionDuplicates([{ ...seed, status: 'cancelled' }],
  [{ ...seed, id: undefined, date: '2026-12-14', time: '10:00' }]);
assert.strictEqual(rebook.fresh.length, 1, 'cancelled-only number re-book hoga');
assert.strictEqual(rebook.duplicates.length, 0);
/* Update conflict helper: dusri trip wala number conflict, apna number
 * (excludeId) aur cancelled trip wala number conflict nahi */
const other = { id: 'other-1', guest_name: 'Dusra Guest',
  contact: '+91 90000 00009', status: 'assigned' };
assert.strictEqual(
  L.findPhoneConflict([seed, other], '9000000009', 'seed-1').id, 'other-1');
assert.strictEqual(
  L.findPhoneConflict([seed, other], '+91 99749 63365', 'seed-1'), null,
  'apna number rakhna conflict nahi');
assert.strictEqual(
  L.findPhoneConflict([{ ...other, status: 'cancelled' }],
    '9000000009', 'seed-1'), null,
  'cancelled trip wala number conflict nahi');
assert.strictEqual(L.findPhoneConflict([seed], '', 'other-1'), null,
  'khaali number par conflict nahi');

/* ---------- Urgency window ---------- */
const now = new Date('2026-12-12T20:15:00');
const mk = (time, status) => ({ date: '2026-12-12', time, status: status || 'assigned' });
assert.strictEqual(L.urgency(mk('20:30'), now).level, 'urgent', 'theek 15 min = urgent');
assert.strictEqual(L.urgency(mk('20:29'), now).level, 'urgent');
assert.strictEqual(L.urgency(mk('20:31'), now).level, 'normal', '16 min = urgent nahi');
assert.strictEqual(L.urgency(mk('20:15'), now).level, 'urgent', 'abhi ka time urgent');
assert.strictEqual(L.urgency(mk('20:10'), now).level, 'overdue', 'time nikal gaya');
assert.strictEqual(L.urgency(mk('20:20', 'done'), now).level, 'none', 'done kabhi urgent nahi');
assert.strictEqual(L.urgency(mk('20:20', 'cancelled'), now).level, 'none');
assert.strictEqual(L.urgency(mk('20:20', 'en_route'), now).level, 'urgent');
assert.strictEqual(L.urgency({ date: '2026-12-12', time: '', status: 'assigned' }, now).level, 'none');

/* ---------- Next trip ---------- */
const board = [
  { id: 1, guest_name: 'Done Wala', date: '2026-12-12', time: '20:20', status: 'done' },
  { id: 2, guest_name: 'Pushpak ji', date: '2026-12-12', time: '21:00', status: 'assigned' },
  { id: 3, guest_name: 'Magraj ji', date: '2026-12-12', time: '20:30', status: 'not_assigned' },
  { id: 4, guest_name: 'Cancel Wala', date: '2026-12-12', time: '20:18', status: 'cancelled' }
];
assert.strictEqual(L.nextTrip(board, now).guest_name, 'Magraj ji', 'agli trip sabse pehli pending');
/* Overdue pending trip agli se pehle priority hai */
const withOverdue = board.concat([
  { id: 5, guest_name: 'Late Guest', date: '2026-12-12', time: '20:05', status: 'en_route' }
]);
assert.strictEqual(L.nextTrip(withOverdue, now).guest_name, 'Late Guest');
assert.deepStrictEqual(
  L.urgentTrips(withOverdue, now).map(t => t.guest_name), ['Late Guest', 'Magraj ji']);
assert.strictEqual(L.nextTrip([], now), null);


/* ---------- Tabs: Trips / Complete / Cancelled ---------- */
assert.strictEqual(L.tabForStatus('not_assigned'), 'trips');
assert.strictEqual(L.tabForStatus('assigned'), 'trips');
assert.strictEqual(L.tabForStatus('en_route'), 'trips');
assert.strictEqual(L.tabForStatus('picked_up'), 'trips');
assert.strictEqual(L.tabForStatus('done'), 'complete');
assert.strictEqual(L.tabForStatus('Complete'), 'complete');
assert.strictEqual(L.tabForStatus('cancelled'), 'cancelled');
const tabBoard = [
  { id: 1, guest_name: 'Pending', date: '2026-12-12', time: '21:00', status: 'assigned' },
  { id: 2, guest_name: 'Done Late', date: '2026-12-12', time: '20:30', status: 'done' },
  { id: 3, guest_name: 'Done Early', date: '2026-12-12', time: '12:15', status: 'done' },
  { id: 4, guest_name: 'Cancel Wala', date: '2026-12-12', time: '22:30', status: 'cancelled' },
  { id: 5, guest_name: 'Kal Pending', date: '2026-12-13', time: '09:00', status: 'not_assigned' },
  { id: 6, guest_name: 'Kal Done', date: '2026-12-13', time: '10:00', status: 'done' }
];
assert.deepStrictEqual(
  L.tripsForTab(tabBoard, 'trips', '2026-12-12').map(t => t.guest_name),
  ['Pending'], 'Trips tab me sirf active, selected date');
assert.deepStrictEqual(
  L.tripsForTab(tabBoard, 'complete', '2026-12-12').map(t => t.guest_name),
  ['Done Late', 'Done Early'], 'Complete tab nayi pehle, selected date');
assert.deepStrictEqual(
  L.tripsForTab(tabBoard, 'cancelled', '2026-12-12').map(t => t.guest_name),
  ['Cancel Wala']);
assert.deepStrictEqual(L.tabCounts(tabBoard, '2026-12-12'),
  { trips: 1, complete: 2, cancelled: 1 });
assert.deepStrictEqual(L.tabCounts(tabBoard, '2026-12-13'),
  { trips: 1, complete: 1, cancelled: 0 });
/* Urgent sirf active trips par hai, complete/cancelled par nahi */
assert.deepStrictEqual(
  L.urgentTrips(tabBoard, new Date('2026-12-12T20:20:00'))
    .map(t => t.guest_name),
  [], 'done/cancelled urgent nahi, pending abhi 40 min door hai');

/* Driver ka known contact (chip assign ke liye) */
assert.deepStrictEqual(L.knownDriverContacts([
  { driver: 'Mahendra', driver_contact: '8369253742', date: '2026-12-12', time: '12:15' },
  { driver: 'Ramesh', driver_contact: '', date: '2026-12-12', time: '20:30' }
]), { Mahendra: '8369253742' });

console.log('logic.test.js PASS — availability, sorting, status, tabs, dedupe, urgency, next trip sahi hai');
