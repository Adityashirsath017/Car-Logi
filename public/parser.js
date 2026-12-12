/*
 * Rough guest-list parser (Hindi / Hinglish / English).
 * Works in the browser (window.TripParser) and in Node (require).
 * It never invents a driver or car.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TripParser = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var MONTHS = {
    jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3,
    apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
    aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10,
    nov: 11, november: 11, dec: 12, december: 12
  };

  // Common place-name spellings people type in rough lists.
  var PLACE_FIXES = {
    lonvala: 'Lonavala', lonavla: 'Lonavala', lonavala: 'Lonavala',
    panvel: 'Panvel', borivali: 'Borivali', borivli: 'Borivali',
    resort: 'Resort', mumbai: 'Mumbai', pune: 'Pune', thane: 'Thane',
    dadar: 'Dadar', bandra: 'Bandra', andheri: 'Andheri',
    airport: 'Airport', station: 'Station', hotel: 'Hotel'
  };

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function todayStr(d) {
    d = d || new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function addDays(dateStr, days) {
    var p = dateStr.split('-').map(Number);
    var d = new Date(p[0], p[1] - 1, p[2] + days);
    return todayStr(d);
  }

  function cleanPlace(s) {
    if (!s) return '';
    s = String(s).replace(/[:\-–—.]+$/g, '').replace(/\s+/g, ' ').trim();
    if (!s) return '';
    return s.split(' ').map(function (w) {
      var fix = PLACE_FIXES[w.toLowerCase()];
      if (fix) return fix;
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    }).join(' ');
  }

  // "8:30 pm" / "10.30 PM" / "9 am" / "9 baje" -> "20:30" / "22:30" / "09:00"
  function parseTimeToken(text) {
    if (!text) return '';
    var t = String(text).toLowerCase();
    var m = t.match(/(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?/);
    if (!m) return '';
    var h = parseInt(m[1], 10);
    var min = m[2] ? parseInt(m[2], 10) : 0;
    var ap = m[3] ? m[3].replace(/\./g, '') : '';
    if (!ap) {
      if (/\b(subah|morning)\b/.test(t)) ap = 'am';
      else if (/\b(shaam|sham|raat|evening|night|dopahar)\b/.test(t)) ap = 'pm';
    }
    if (h > 23 || min > 59) return '';
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
    return pad(h) + ':' + pad(min);
  }

  function findTimeInLine(line) {
    var m = line.match(/\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)/i) ||
            line.match(/\d{1,2}[:.]\d{2}/) ||
            line.match(/\d{1,2}\s*(?:baje|bje)/i);
    return m ? parseTimeToken(m[0] + ' ' + line) : '';
  }

  function parseDateInText(text, today) {
    var t = text.toLowerCase();
    if (/\bkal\b|\btomorrow\b/.test(t)) return addDays(today, 1);
    if (/\baaj\b|\btoday\b/.test(t)) return today;
    var m = t.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return m[1] + '-' + pad(+m[2]) + '-' + pad(+m[3]);
    m = t.match(/(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?/);
    if (m && +m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) {
      var y = m[3] ? (+m[3] < 100 ? 2000 + +m[3] : +m[3]) : +today.slice(0, 4);
      return y + '-' + pad(+m[2]) + '-' + pad(+m[1]);
    }
    m = t.match(/(\d{1,2})(?:st|nd|rd|th)?[\s\-]+(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*/);
    if (m) return today.slice(0, 4) + '-' + pad(MONTHS[m[2]]) + '-' + pad(+m[1]);
    m = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[\s\-]+(\d{1,2})(?:st|nd|rd|th)?\b/);
    if (m) return today.slice(0, 4) + '-' + pad(MONTHS[m[1]]) + '-' + pad(+m[2]);
    return '';
  }

  function parseBlock(block, today) {
    var trip = {
      guest_name: '', contact: '', adults: 1, children: 0,
      pickup: '', drop_location: '', date: '', time: '', train_time: '',
      driver: '', car: '', status: 'not_assigned', notes: ''
    };
    var lines = block.split(/\n/).map(function (l) { return l.trim(); }).filter(Boolean);
    var nameCandidates = [];

    lines.forEach(function (raw) {
      var line = raw.replace(/\s+/g, ' ').trim();
      var low = line.toLowerCase();

      // Contact number anywhere on the line.
      var phone = line.match(/(\+?\d[\d\s\-]{8,}\d)/);
      if (phone && /(contact|mobile|phone|number|no\.?|call|whatsapp)/i.test(low) || (phone && /^\+?\d[\d\s\-]+$/.test(line))) {
        var digits = phone[1].replace(/[^\d+]/g, '');
        if (digits.replace(/\D/g, '').length >= 10) trip.contact = digits;
        if (/^(contact|mobile|phone|number|no)/i.test(low)) return;
      }

      // Train time (kept separate from trip time).
      if (/train/.test(low)) {
        var tt = findTimeInLine(line);
        if (tt) trip.train_time = tt;
        return;
      }

      // Pax.
      var ad = low.match(/(\d+)\s*adults?/);
      var ch = low.match(/(\d+)\s*(?:child|children|kids?|bachche|bacche)/);
      if (ad) trip.adults = parseInt(ad[1], 10);
      if (ch) trip.children = parseInt(ch[1], 10);
      if (/^pax\b/.test(low)) return;

      // Explicit date line.
      if (/^date\b/.test(low)) {
        var d = parseDateInText(line, today);
        if (d) trip.date = d;
        return;
      }

      // Explicit time line.
      if (/^(time|samay|pickup time|drop time)\b/.test(low)) {
        var tm = findTimeInLine(line);
        if (tm) trip.time = tm;
        return;
      }

      // Guest name line.
      var nameMatch = line.match(/^(?:guest\s*name|name|guest)\s*[:\-–]?\s*(.+)$/i);
      if (nameMatch) { trip.guest_name = nameMatch[1].trim(); return; }

      // "Resort to Panvel" / "X se Y" / "X -> Y"
      var route = line.match(/^(.+?)\s+(?:to|se|->|→|–|-)\s+(.+)$/i);
      if (route && !/contact|time|pax/i.test(low) && route[1].length <= 40 && route[2].length <= 40 &&
          !/\d{5,}/.test(line)) {
        trip.pickup = cleanPlace(route[1]);
        trip.drop_location = cleanPlace(route[2].replace(/\b(drop|pickup)\b/gi, ''));
        return;
      }

      // "LONVALA drop" / "drop at Lonavala" / "Lonavala drop karna hai"
      var dropM = line.match(/^(.+?)\s+drop\b/i) || line.match(/\bdrop\s*(?:at|to|karna hai|karna|karo)?\s*[:\-]?\s*(.+)$/i);
      if (/\bdrop\b/.test(low) && dropM) {
        var place = cleanPlace(dropM[1].replace(/\b(karna hai|karna|karo|hai)\b/gi, ''));
        if (place && place.length <= 40) { trip.drop_location = place; return; }
      }
      var pickM = line.match(/^(.+?)\s+pickup\b/i) || line.match(/\bpickup\s*(?:from|at)?\s*[:\-]?\s*(.+)$/i);
      if (/\bpickup\b/.test(low) && pickM) {
        var pp = cleanPlace(pickM[1]);
        if (pp && pp.length <= 40) { trip.pickup = pp; return; }
      }

      // Loose date / time inside a sentence.
      if (!trip.date) { var dd = parseDateInText(line, today); if (dd && /\b(kal|aaj|tomorrow|today|date)\b/.test(low)) trip.date = dd; }
      if (!trip.time) { var lt = findTimeInLine(line); if (lt && /\b(baje|am|pm)\b/i.test(low)) trip.time = lt; }

      nameCandidates.push(line);
    });

    if (!trip.guest_name && nameCandidates.length) {
      // First leftover line that does not look like a place/route is the name.
      for (var i = 0; i < nameCandidates.length; i++) {
        var c = nameCandidates[i];
        if (!/\b(drop|pickup|to|train|time|contact|pax)\b/i.test(c) && c.length <= 50) {
          trip.guest_name = c;
          nameCandidates.splice(i, 1);
          break;
        }
      }
    }
    if (nameCandidates.length) trip.notes = nameCandidates.join(' ');

    // "Gaurav + 4" means Gaurav plus 4 more = 5 adults.
    var plus = trip.guest_name.match(/\+\s*(\d+)/);
    if (plus && !/adults?/i.test(block)) trip.adults = 1 + parseInt(plus[1], 10);

    if (!trip.date) trip.date = today;

    var missing = [];
    if (!trip.guest_name) missing.push('guest_name');
    if (!trip.time) missing.push('time');
    if (!trip.pickup && !trip.drop_location) missing.push('place');
    trip.incomplete = missing.length > 0;
    trip.missing = missing;
    return trip;
  }

  /*
   * Parse a rough list into trips.
   * options.today: 'YYYY-MM-DD' used for undated trips (defaults to today).
   * Returns { trips: [...], complete: [...], incomplete: [...] }
   */
  function parseTripText(text, options) {
    options = options || {};
    var today = options.today || todayStr(options.now);
    var blocks = String(text || '')
      .split(/\n\s*\n+/)
      .map(function (b) { return b.trim(); })
      .filter(Boolean);
    // A single block with several "Guest name" lines is several guests.
    var expanded = [];
    blocks.forEach(function (b) {
      var parts = b.split(/\n(?=\s*(?:guest\s*name|name)\s*[:\-])/i);
      parts.forEach(function (p) { if (p.trim()) expanded.push(p); });
    });
    var trips = expanded.map(function (b) { return parseBlock(b, today); });
    return {
      trips: trips,
      complete: trips.filter(function (t) { return !t.incomplete; }),
      incomplete: trips.filter(function (t) { return t.incomplete; })
    };
  }

  return { parseTripText: parseTripText, parseTimeToken: parseTimeToken, todayStr: todayStr };
});
