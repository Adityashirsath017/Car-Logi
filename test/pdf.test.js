'use strict';
const assert = require('assert');
const P = require('../public/pdf');

const now = new Date('2026-12-12T17:10:00');
const trips = [
  { id: 5, guest_name: 'Kal Wala', contact: '9000000005', adults: 2, children: 0,
    pickup: 'Resort', drop_location: 'Lonavala', date: '2026-12-13', time: '09:00',
    train_time: '10:30', driver: '', driver_contact: '', car: '', status: 'not_assigned' },
  { id: 1, guest_name: 'Magraj ji', contact: '9974963365', adults: 1, children: 0,
    pickup: 'Resort', drop_location: 'Panvel', date: '2026-12-12', time: '20:30',
    train_time: '', driver: '', driver_contact: '', car: '', status: 'not_assigned' },
  { id: 2, guest_name: 'Done Wala', contact: '9000000002', date: '2026-12-12',
    time: '21:00', status: 'done' },
  { id: 3, guest_name: 'Cancel Wala', contact: '9000000003', date: '2026-12-12',
    time: '21:30', status: 'cancelled' },
  { id: 4, guest_name: 'Purana Wala', contact: '9000000004', date: '2026-12-11',
    time: '21:00', status: 'assigned' },
  { id: 6, guest_name: 'Late Wala', contact: '9000000006', adults: 3, children: 1,
    pickup: 'Panvel station', drop_location: 'Resort', date: '2026-12-12',
    time: '16:00', train_time: '', driver: 'Mahendra',
    driver_contact: '8369253742', car: 'MH47 BY 8541 Desire', status: 'en_route' },
  { id: 7, guest_name: 'Pickup Wala', contact: '9000000007', date: '2026-12-14',
    time: '08:00', status: 'picked_up' }
];

/* Filter: done/cancelled/purani date bahar, aaj ka overdue active andar */
const upcoming = P.upcomingBookings(trips, now);
assert.deepStrictEqual(upcoming.map(t => t.guest_name),
  ['Late Wala', 'Magraj ji', 'Kal Wala', 'Pickup Wala'],
  'date+time sorting, sirf active aaj/aage wali');
assert.strictEqual(upcoming[0]._overdue, true, 'aaj time nikal gaya = overdue mark');
assert.strictEqual(upcoming[1]._overdue, false);
assert.strictEqual(upcoming[0]._statusLabel, 'Gadi nikli');
assert.strictEqual(upcoming[1]._statusLabel, 'Assign nahi hua');
assert.strictEqual(upcoming[3]._statusLabel, 'Pickup ho gaya');

/* Grouping date ke hisaab se */
const groups = P.groupByDate(upcoming);
assert.deepStrictEqual(groups.map(g => [g.date, g.trips.length]),
  [['2026-12-12', 2], ['2026-12-13', 1], ['2026-12-14', 1]]);

/* Filename + date format */
assert.strictEqual(P.pdfFilename(now), 'guest-bookings-2026-12-12.pdf');
assert.strictEqual(P.fmtDateLong('2026-12-12'), '12 Dec 2026, Saturday');
assert.strictEqual(P.fmtTime('20:30'), '8:30 PM');
assert.strictEqual(P.fmtTime('09:00'), '9:00 AM');

/* Sanitize: arrow/symbol ASCII, non-Latin crash nahi */
assert.strictEqual(P.sanitizeText('Resort → Panvel'), 'Resort -> Panvel');
assert.strictEqual(P.sanitizeText('Guest (VIP) ₹500'), 'Guest (VIP) Rs.500');
assert.ok(P.wrapText('a '.repeat(80), 90).length > 1, 'lambi line wrap hoti hai');

/* PDF bytes: header, labelled fields, saare fields khaali par bhi */
const bytes = P.buildUpcomingPdf(trips, now);
const text = Buffer.from(bytes).toString('latin1');
assert.ok(text.startsWith('%PDF-'), 'PDF header');
assert.ok(text.includes('Guest Car Logistics - Upcoming Bookings'));
assert.ok(text.includes('Total upcoming bookings: 4'));
assert.ok(text.includes('12 Dec 2026, Saturday \\(Aaj\\) - 2 bookings'),
  'date heading din ke naam ke saath');
assert.ok(text.includes('1. Late Wala'));
assert.ok(text.includes('Mobile: 9000000006'));
assert.ok(text.includes('Time: 4:00 PM \\(time ho gaya\\)'), 'overdue mark PDF me');
assert.ok(text.includes('Pickup: Panvel station'));
assert.ok(text.includes('Drop: Resort'));
assert.ok(text.includes('Pax: 3 Adult, 1 Child'));
assert.ok(text.includes('Train: -'), 'khaali train bhi dikhta hai');
assert.ok(text.includes('Driver: Mahendra'));
assert.ok(text.includes('Driver Mobile: 8369253742'));
assert.ok(text.includes('Car: MH47 BY 8541 Desire'));
assert.ok(text.includes('Status: Gadi nikli'));
assert.ok(text.includes('Driver: - \\(assign nahi\\)'), 'unassigned saaf dikhta hai');
assert.ok(text.includes('Driver Mobile: -'));
assert.ok(text.includes('Car: -'));
assert.ok(text.includes('Status: Assign nahi hua'));
assert.ok(!text.includes('Done Wala'), 'done PDF me nahi');
assert.ok(!text.includes('Cancel Wala'), 'cancelled PDF me nahi');
assert.ok(!text.includes('Purana Wala'), 'purani date PDF me nahi');
/* Write-in lines: assigned par value print, unassigned par khaali line */
assert.ok(text.includes('Car No: MH47 BY 8541 Desire'),
  'assigned car write-in line par print');
assert.ok(text.includes('Driver Name: Mahendra'),
  'assigned driver write-in line par print');
assert.ok(text.includes('Car No: ______________________________'),
  'unassigned car ke liye khaali line');
assert.ok(text.includes(
  'Driver Name: ____________________ | Driver Mobile: ____________________'),
  'unassigned driver/mobile ke liye khaali lines');
assert.ok(/Page 1 of \d+/.test(text), 'footer page number');
assert.ok(text.trimEnd().endsWith('%%EOF'));

/* Khaali list par bhi sahi PDF */
const emptyText = Buffer.from(P.buildUpcomingPdf([], now)).toString('latin1');
assert.ok(emptyText.startsWith('%PDF-'));
assert.ok(emptyText.includes('Koi upcoming booking nahi hai.'));
assert.ok(emptyText.includes('Total upcoming bookings: 0'));

/* Multi-page: bahut saari bookings par Page X of Y, block page par
 * aadha nahi tutna chahiye isliye pages 1 se zyada honge */
const many = [];
for (let i = 0; i < 40; i++) {
  many.push({
    id: 'm' + i, guest_name: 'Guest Number ' + (i + 1),
    contact: '9000000' + String(100 + i), adults: 2, children: 1,
    pickup: 'Resort main gate', drop_location: 'Lonavala station',
    date: '2026-12-' + (12 + Math.floor(i / 10)), time: '1' + (i % 10) + ':00',
    train_time: '22:30', driver: 'Driver ' + i,
    driver_contact: '8369253742', car: 'MH47 BY 8541 Desire',
    status: 'assigned'
  });
}
const manyText = Buffer.from(P.buildUpcomingPdf(many, now)).toString('latin1');
const pageCount = (manyText.match(/\/Type \/Page[^s]/g) || []).length;
assert.ok(pageCount > 1, 'multi-page PDF, pages=' + pageCount);
assert.ok(manyText.includes('Page 1 of ' + pageCount));
assert.ok(manyText.includes('Page ' + pageCount + ' of ' + pageCount));
assert.ok(manyText.includes('40. Guest Number 40'), 'saari bookings PDF me');

console.log('pdf.test.js PASS — upcoming filter, grouping, labelled blocks, multi-page PDF sahi hai');
