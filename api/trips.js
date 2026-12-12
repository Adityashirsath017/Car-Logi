/*
 * /api/trips
 *   GET    ?date=YYYY-MM-DD   list trips (all trips when date is omitted)
 *   POST   { trip } or { trips: [...] }   add one or many trips.
 *          Duplicate trips (same normalized phone + date + time)
 *          save nahi hoti; response me duplicates aur
 *          duplicateCount report hota hai. Bulk add me baaki fresh
 *          trips save ho jati hain. Sab duplicate hon to 200, kuch
 *          save hua ho to 201.
 *   PUT/PATCH { id, ...fields }           update one trip
 * There is intentionally NO delete handler: records are permanent.
 * Wrong trips are marked Cancelled and stay in history.
 */
'use strict';
const db = require('../lib/db');

const DUPLICATE_MESSAGE =
  'Ye trip pehle se save hai (same number, date, time), duplicate save nahi kiya.';

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  try {
    if (req.method === 'GET') {
      const date = (req.query && req.query.date) || '';
      const trips = await db.listTrips(date || undefined);
      return res.status(200).json({ trips });
    }

    if (req.method === 'POST') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      const trips = Array.isArray(body.trips) ? body.trips
        : body.trip ? [body.trip]
        : [body];
      const valid = trips.filter(t => t && (t.guest_name || t.drop_location || t.pickup));
      if (!valid.length) {
        return res.status(400).json({ error: 'Koi trip detail nahi mili.' });
      }
      const result = await db.insertTrips(valid);
      const payload = {
        trips: result.trips,
        duplicates: result.duplicates,
        duplicateCount: result.duplicateCount
      };
      if (result.duplicateCount > 0) payload.message = DUPLICATE_MESSAGE;
      return res.status(result.trips.length ? 201 : 200).json(payload);
    }

    if (req.method === 'PUT' || req.method === 'PATCH') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      if (body.id == null) return res.status(400).json({ error: 'id chahiye.' });
      const { id, ...patch } = body;
      /* Status ka faisla db layer karta hai: driver milne par sirf
       * not_assigned -> assigned, en_route/picked_up/done peeche
       * kabhi nahi jata. */
      const updated = await db.updateTrip(id, patch);
      if (!updated) return res.status(404).json({ error: 'Trip nahi mili.' });
      return res.status(200).json({ trip: updated });
    }

    res.setHeader('Allow', 'GET, POST, PUT, PATCH');
    return res.status(405).json({ error: 'Method not allowed. Records delete nahi hote.' });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Server error. Dobara try karo.' });
  }
};
