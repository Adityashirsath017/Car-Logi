/*
 * /api/trips
 *   GET    ?date=YYYY-MM-DD   list trips (all trips when date is omitted)
 *   POST   { trip } or { trips: [...] }   add one or many trips
 *   PUT/PATCH { id, ...fields }           update one trip
 * There is intentionally NO delete handler: records are permanent.
 * Wrong trips are marked Cancelled and stay in history.
 */
'use strict';
const db = require('../lib/db');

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
      const inserted = await db.insertTrips(valid);
      return res.status(201).json({ trips: inserted });
    }

    if (req.method === 'PUT' || req.method === 'PATCH') {
      const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
      if (body.id == null) return res.status(400).json({ error: 'id chahiye.' });
      const { id, ...patch } = body;
      if (patch.driver && (!patch.status || patch.status === 'Not assigned')) {
        patch.status = 'Assigned';
      }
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
