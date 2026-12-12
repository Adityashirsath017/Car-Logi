/*
 * Local dev server only (Vercel runs api/trips.js + api/drivers.js +
 * public/ by itself).
 *   npm start          -> http://localhost:3000
 * Without DATABASE_URL it uses the local JSON file store (data/trips.json).
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const tripsHandler = require('./api/trips');
const driversHandler = require('./api/drivers');

const PUBLIC = path.join(__dirname, 'public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const PORT = process.env.PORT || 3000;

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');

  const apiHandler = url.pathname === '/api/trips' ? tripsHandler
    : url.pathname === '/api/drivers' ? driversHandler
    : null;
  if (apiHandler) {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', async () => {
      req.query = Object.fromEntries(url.searchParams);
      try { req.body = raw ? JSON.parse(raw) : {}; } catch (e) { req.body = {}; }
      res.status = code => { res.statusCode = code; return res; };
      res.json = obj => { res.end(JSON.stringify(obj)); };
      await apiHandler(req, res);
    });
    return;
  }

  const file = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
  const full = path.join(PUBLIC, path.normalize(file));
  if (!full.startsWith(PUBLIC) || !fs.existsSync(full)) {
    res.writeHead(404); return res.end('Not found');
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(full)] || 'text/plain' });
  fs.createReadStream(full).pipe(res);
});

server.listen(PORT, () => {
  console.log(`Guest Car Logistics local: http://localhost:${PORT}`);
  console.log(process.env.DATABASE_URL
    ? 'Database: Postgres (DATABASE_URL set)'
    : 'Database: local JSON file store (data/trips.json) — sirf local testing ke liye');
});
