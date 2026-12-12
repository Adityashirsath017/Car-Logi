'use strict';
const assert = require('assert');
const { parseTripText } = require('../public/parser');

const rough = `Guest name -  magraj ji 
Contact no - 9974963365
Resort to panvel 
Time - 8:30 pm

Guest name - Gaurav + 4
Contact no - 9886157221
Resort to borivali 
Time - 10.30 PM

Pushpak ji 
Pax :- 2 adults 2 child
LONVALA drop 
Time :- 9 pm 
Train time :- 10:30 pm
Contact no. :- +919036255910


Shripal
Pax :- 2 adults
LONVALA drop 
Time :- 9 am
Date :- 13-Dec 
Train time :- 10:30 am
Contact no. :- +919724032915`;

const { trips, complete, incomplete } = parseTripText(rough, { today: '2026-12-12' });
assert.strictEqual(trips.length, 4, '4 trips parse hone chahiye');
assert.strictEqual(complete.length, 4, 'chaaro complete');
assert.strictEqual(incomplete.length, 0);

const [magraj, gaurav, pushpak, shripal] = trips;
assert.deepStrictEqual(
  [magraj.guest_name, magraj.contact, magraj.pickup, magraj.drop_location, magraj.date, magraj.time],
  ['magraj ji', '9974963365', 'Resort', 'Panvel', '2026-12-12', '20:30']);
assert.strictEqual(gaurav.adults, 5, 'Gaurav + 4 = 5 adults');
assert.strictEqual(gaurav.drop_location, 'Borivali');
assert.strictEqual(gaurav.time, '22:30');
assert.deepStrictEqual([pushpak.adults, pushpak.children], [2, 2]);
assert.strictEqual(pushpak.drop_location, 'Lonavala', 'LONVALA -> Lonavala');
assert.strictEqual(pushpak.time, '21:00');
assert.strictEqual(pushpak.train_time, '22:30', 'train time alag');
assert.strictEqual(shripal.date, '2026-12-13');
assert.strictEqual(shripal.time, '09:00');
assert.strictEqual(shripal.train_time, '10:30');
assert.strictEqual(shripal.adults, 2);
for (const t of trips) {
  assert.strictEqual(t.driver, '', 'driver invent nahi hona chahiye');
  assert.strictEqual(t.car, '', 'car invent nahi honi chahiye');
  assert.strictEqual(t.driver_contact, '', 'driver contact invent nahi hona chahiye');
}

// Incomplete trip: naam hai, time/jagah nahi -> form me khulna chahiye.
const bad = parseTripText('Ramesh ji\nContact no - 9876543210', { today: '2026-12-12' });
assert.strictEqual(bad.incomplete.length, 1);
assert.ok(bad.incomplete[0].missing.includes('time'));


/* ---------- Owner ka exact labelled example ---------- */
const labelled = parseTripText(`Guest no - Rakesh jain 
 Contact no -9320473608
Pick up Panvel station 
Time - 12.15 pm
MAHENDRA - 8369253742
Car no. :- MH47 BY 8541 desire`, { today: '2026-12-12' });
assert.strictEqual(labelled.trips.length, 1);
assert.strictEqual(labelled.complete.length, 1, 'labelled example complete');
const rakesh = labelled.trips[0];
assert.strictEqual(rakesh.guest_name, 'Rakesh jain',
  '"no - Rakesh jain" nahi, sirf naam');
assert.strictEqual(rakesh.contact, '9320473608');
assert.strictEqual(rakesh.pickup, 'Panvel station');
assert.strictEqual(rakesh.drop_location, '', 'drop invent nahi hona chahiye');
assert.strictEqual(rakesh.date, '2026-12-12');
assert.strictEqual(rakesh.time, '12:15');
assert.strictEqual(rakesh.driver, 'Mahendra');
assert.strictEqual(rakesh.driver_contact, '8369253742');
assert.strictEqual(rakesh.car, 'MH47 BY 8541 Desire');
assert.strictEqual(rakesh.notes, '', 'driver/car notes me nahi jana chahiye');

/* ---------- Simple boli (natural Hinglish) ---------- */
const natural1 = parseTripText(
  'Rakesh jain ko Panvel station se 12.15 pm pickup karna hai, number 9320473608, driver Mahendra 8369253742, car MH47 BY 8541 Desire',
  { today: '2026-12-12' }).trips[0];
assert.deepStrictEqual(
  [natural1.guest_name, natural1.contact, natural1.pickup,
   natural1.drop_location, natural1.time, natural1.driver,
   natural1.driver_contact, natural1.car],
  ['Rakesh jain', '9320473608', 'Panvel station', '', '12:15',
   'Mahendra', '8369253742', 'MH47 BY 8541 Desire']);

const natural2 = parseTripText(
  'Magraj ji ko resort se Panvel chhodna hai 8.30 pm, contact 9974963365',
  { today: '2026-12-12' }).trips[0];
assert.deepStrictEqual(
  [natural2.guest_name, natural2.pickup, natural2.drop_location,
   natural2.time, natural2.contact],
  ['Magraj ji', 'Resort', 'Panvel', '20:30', '9974963365']);

const natural3 = parseTripText(
  'Pushpak ji 2 adult 2 bacche, Lonavala drop 9 pm, train 10.30 pm, number 9036255910',
  { today: '2026-12-12' }).trips[0];
assert.deepStrictEqual(
  [natural3.guest_name, natural3.adults, natural3.children,
   natural3.drop_location, natural3.time, natural3.train_time,
   natural3.contact],
  ['Pushpak ji', 2, 2, 'Lonavala', '21:00', '22:30', '9036255910']);

const natural4 = parseTripText(
  'Kal subah 9 baje Shripal ko Lonavala drop karna hai, train 10.30 am, number 9724032915',
  { today: '2026-12-12' }).trips[0];
assert.deepStrictEqual(
  [natural4.guest_name, natural4.date, natural4.time,
   natural4.drop_location, natural4.train_time, natural4.contact],
  ['Shripal', '2026-12-13', '09:00', 'Lonavala', '10:30', '9724032915']);

const natural5 = parseTripText(
  'Gaurav plus 4 log, resort se Borivali 10.30 pm, number 9886157221',
  { today: '2026-12-12' }).trips[0];
assert.deepStrictEqual(
  [natural5.guest_name, natural5.adults, natural5.pickup,
   natural5.drop_location, natural5.time, natural5.contact],
  ['Gaurav', 5, 'Resort', 'Borivali', '22:30', '9886157221']);

/* Aaj/shaam, parso/raat cues */
const shaam = parseTripText(
  'Aaj shaam 7 baje Ramesh ko Thane drop karna hai, number 9000000011',
  { today: '2026-12-12' }).trips[0];
assert.deepStrictEqual([shaam.date, shaam.time, shaam.drop_location],
  ['2026-12-12', '19:00', 'Thane']);
const parso = parseTripText(
  'Parso raat 10 baje Suresh ko Pune drop karna hai, number 9000000012',
  { today: '2026-12-12' }).trips[0];
assert.deepStrictEqual([parso.date, parso.time], ['2026-12-14', '22:00']);

/* ---------- Driver / car / guest label variants ---------- */
const driverComma = parseTripText(`Guest name: Rakesh jain
Mobile: 9320473608
Pickup from Panvel station
Time: 12.15 pm
Driver - Mahendra, 8369253742
Gadi no MH47 BY 8541 desire`, { today: '2026-12-12' }).trips[0];
assert.deepStrictEqual(
  [driverComma.guest_name, driverComma.contact, driverComma.pickup,
   driverComma.driver, driverComma.driver_contact, driverComma.car],
  ['Rakesh jain', '9320473608', 'Panvel station',
   'Mahendra', '8369253742', 'MH47 BY 8541 Desire']);

const driverLabels = parseTripText(`Name = Rakesh jain
Phone = 9320473608
Drop to Lonavala
Time = 9 pm
Driver name: Mahendra
Driver contact: 8369253742
Car: Innova MH12AB1234`, { today: '2026-12-12' }).trips[0];
assert.deepStrictEqual(
  [driverLabels.guest_name, driverLabels.drop_location,
   driverLabels.driver, driverLabels.driver_contact, driverLabels.car],
  ['Rakesh jain', 'Lonavala', 'Mahendra', '8369253742',
   'MH12 AB 1234 Innova']);

/* Plate sentence me kahin bhi ho, car wahi hai. Dusra number driver ka. */
const plateAnywhere = parseTripText(
  'Rakesh jain ko Panvel station se 12.15 pm pickup karna hai, MH47 BY 8541 Desire aayegi, number 9320473608, Mahendra 8369253742',
  { today: '2026-12-12' }).trips[0];
assert.strictEqual(plateAnywhere.car, 'MH47 BY 8541 Desire');
assert.strictEqual(plateAnywhere.driver, 'Mahendra');
assert.strictEqual(plateAnywhere.driver_contact, '8369253742');
assert.strictEqual(plateAnywhere.contact, '9320473608');

/* ---------- Bulk: har guest ka apna driver/car sahi guest par ---------- */
const bulk = parseTripText(`Rakesh jain ko Panvel station se 12.15 pm pickup karna hai, number 9320473608, driver Mahendra 8369253742, car MH47 BY 8541 Desire

Magraj ji ko resort se Panvel chhodna hai 8.30 pm, contact 9974963365, driver Ramesh 9000000021, car MH12 AB 1234 Innova`,
  { today: '2026-12-12' });
assert.strictEqual(bulk.trips.length, 2, 'bulk me 2 guest');
assert.strictEqual(bulk.complete.length, 2);
assert.deepStrictEqual(
  [bulk.trips[0].guest_name, bulk.trips[0].driver,
   bulk.trips[0].driver_contact, bulk.trips[0].car],
  ['Rakesh jain', 'Mahendra', '8369253742', 'MH47 BY 8541 Desire']);
assert.deepStrictEqual(
  [bulk.trips[1].guest_name, bulk.trips[1].driver,
   bulk.trips[1].driver_contact, bulk.trips[1].car],
  ['Magraj ji', 'Ramesh', '9000000021', 'MH12 AB 1234 Innova']);

/* Bina blank line ke, har line naya guest (boli wala) */
const bulkLines = parseTripText(
  'Rakesh jain ko Panvel station se 12.15 pm pickup karna hai, number 9320473608\n' +
  'Magraj ji ko resort se Panvel chhodna hai 8.30 pm, contact 9974963365',
  { today: '2026-12-12' });
assert.strictEqual(bulkLines.trips.length, 2, 'har line naya guest');
assert.deepStrictEqual(bulkLines.trips.map(t => t.guest_name),
  ['Rakesh jain', 'Magraj ji']);

console.log('parser.test.js PASS — labelled + natural Hinglish, driver/car sahi parse hue');
