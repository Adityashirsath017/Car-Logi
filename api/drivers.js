/*
 * /api/drivers — driver/car master list
 *   GET                       saare drivers, naam ke order me.
 *                             List khaali ho to owner ki fleet list
 *                             (7 driver) pehle seed ho jati hai.
 *   POST   { driver } ya seedha fields
 *                             naya driver add karo. Duplicate sirf
 *                             normalized number (contact ya
 *                             alt_contact) se decide hota hai: wahi
 *                             number kisi maujood driver par ho to
 *                             save nahi hota, 200 + duplicate report.
 *                             Save ho jaye to 201.
 *   PUT/PATCH { id, ...fields }
 *                             driver edit karo. Number badal kar
 *                             dusre driver wala number lagaya to 409.
 *                             active=false karne se driver assign
 *                             list se hat jata hai.
 * Yahan bhi jaan-boojh kar koi delete handler nahi hai: driver
 * record permanent hai, band karna ho to active=false karo.
 */
'use strict';
const db = require('../lib/db');

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method === 'GET') {
      const result = await db.listDriversResult();
      return res.status(200).json(
        { drivers: result.drivers, degraded: Boolean(result.degraded) });
    }

    if (req.method === 'POST') {
      const body = typeof req.body === 'string'
        ? JSON.parse(req.body || '{}') : (req.body || {});
      const driver = body.driver || body;
      if (!driver || (!driver.name && !driver.contact)) {
        return res.status(400).json(
          { error: 'Driver ka naam ya number chahiye.' });
      }
      const result = await db.insertDriver(driver);
      if (result.duplicate) {
        return res.status(200).json({
          driver: null,
          duplicate: true,
          duplicateCount: 1,
          existingId: result.existingId,
          existingName: result.existingName,
          message: 'Ye driver number pehle se save hai' +
            (result.existingName ? ' (' + result.existingName + ')' : '') +
            ', duplicate save nahi kiya.'
        });
      }
      return res.status(201).json({ driver: result.driver, duplicate: false });
    }

    if (req.method === 'PUT' || req.method === 'PATCH') {
      const body = typeof req.body === 'string'
        ? JSON.parse(req.body || '{}') : (req.body || {});
      if (body.id == null) return res.status(400).json({ error: 'id chahiye.' });
      const { id, ...patch } = body;
      const updated = await db.updateDriver(id, patch);
      if (!updated) return res.status(404).json({ error: 'Driver nahi mila.' });
      return res.status(200).json({ driver: updated });
    }

    res.setHeader('Allow', 'GET, POST, PUT, PATCH');
    return res.status(405).json(
      { error: 'Method not allowed. Driver delete nahi hota, band (inactive) karo.' });
  } catch (err) {
    if (err && err.code === 'DB_DEGRADED') {
      return res.status(503).json({ error: err.message, degraded: true });
    }
    if (err && err.code === 'DUPLICATE_DRIVER_PHONE') {
      return res.status(err.statusCode || 409).json({
        error: err.message,
        duplicate: true,
        existingId: err.existingId,
        existingName: err.existingName
      });
    }
    console.error(err);
    return res.status(500).json({ error: 'Server error. Dobara try karo.' });
  }
};
