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
}

// Incomplete trip: naam hai, time/jagah nahi -> form me khulna chahiye.
const bad = parseTripText('Ramesh ji\nContact no - 9876543210', { today: '2026-12-12' });
assert.strictEqual(bad.incomplete.length, 1);
assert.ok(bad.incomplete[0].missing.includes('time'));

console.log('parser.test.js PASS — 4 trips sahi parse hue');
