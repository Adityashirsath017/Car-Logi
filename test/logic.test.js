'use strict';
const assert = require('assert');
const { availability } = require('../public/logic');

const trips = [
  { id: 1, date: '2026-12-12', time: '18:45', driver: 'Ramesh', car: 'Innova MH12AB1234', status: 'Assigned' },
  { id: 2, date: '2026-12-12', time: '20:30', driver: '', car: '', status: 'Not assigned' },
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

console.log('logic.test.js PASS — busy/free 2-ghante window sahi hai');
