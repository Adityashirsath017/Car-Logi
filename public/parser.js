/*
 * Rough guest-list parser (Hindi / Hinglish / English).
 * Works in the browser (window.TripParser) and in Node (require).
 *
 * Do tarah ki language samajhta hai:
 * 1. Labelled format: "Guest no - Rakesh jain", "Contact no - ...",
 *    "Pick up Panvel station", "Car no. :- MH47 BY 8541 desire",
 *    bare driver line "MAHENDRA - 8369253742".
 * 2. Simple boli: "Rakesh jain ko Panvel station se 12.15 pm pickup
 *    karna hai, number ..., driver Mahendra ..., car MH47 BY 8541 Desire",
 *    "Kal subah 9 baje Shripal ko Lonavala drop karna hai".
 * Jo detail text me nahi hai, wo invent nahi hoti.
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
  var GENERIC_PLACE_WORDS = { station: true, airport: true, hotel: true };
  var KNOWN_PLACES = {
    lonavala: true, lonvala: true, panvel: true, borivali: true,
    borivli: true, resort: true, mumbai: true, pune: true, thane: true,
    dadar: true, bandra: true, andheri: true
  };
  var CAR_MODELS = {
    desire: 'Desire', dzire: 'Dzire', swift: 'Swift', innova: 'Innova',
    crysta: 'Crysta', ertiga: 'Ertiga', creta: 'Creta', baleno: 'Baleno',
    alto: 'Alto', bolero: 'Bolero', scorpio: 'Scorpio', nexon: 'Nexon',
    punch: 'Punch', venue: 'Venue', seltos: 'Seltos', carens: 'Carens',
    traveller: 'Traveller', traveler: 'Traveller', sedan: 'Sedan',
    suv: 'SUV', hatchback: 'Hatchback', wagonr: 'WagonR', xuv: 'XUV'
  };
  var FILLER_WORDS = {
    hai: true, hain: true, please: true, karna: true, karo: true,
    kar: true, do: true, dena: true, chahiye: true, wala: true,
    wali: true, ke: true, liye: true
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

  function titleWord(w) {
    if (!w) return w;
    return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
  }

  function cleanPlace(s) {
    if (!s) return '';
    s = stripPlaceFiller(String(s).replace(/\s+/g, ' ').trim());
    if (!s) return '';
    return s.split(' ').map(function (w, i) {
      var low = w.toLowerCase();
      var fix = PLACE_FIXES[low];
      /* "Panvel station" me station chhota hi rehne do, jaisa likha tha;
       * akele "station" ya "STATION" ho to Station. */
      if (fix && GENERIC_PLACE_WORDS[low] && i > 0 && w === low) return w;
      if (fix) return fix;
      if (w === w.toUpperCase() || w === low) return titleWord(w);
      return w;
    }).join(' ');
  }

  function stripPlaceFiller(s) {
    s = String(s || '').replace(/^[\s,;:\-–—.]+|[\s,;:\-–—.]+$/g, '').trim();
    var changed = true;
    while (changed && s) {
      changed = false;
      var next = s
        .replace(/^(?:pick\s*up|pickup|drop|from|at|to|se|ko|par|pe)\s+/i, '')
        .replace(/\s+(?:pick\s*up|pickup|drop|chhodna|chhod\s+do|le\s+jana|lena|uthana)(?:\s+(?:karna|karo|hai|hain|do))*$/i, '')
        .replace(/\s+(?:karna|karo|hai|hain|please|se|ko|par|pe)$/i, '')
        .trim();
      if (next !== s) { s = next; changed = true; }
    }
    return s;
  }

  /* Naam jaisa likha hai waisa rakho ("Rakesh jain"), sirf pura
   * ALL-CAPS ya pura chhota driver naam title-case karo ("MAHENDRA"
   * -> "Mahendra"). */
  function cleanPersonName(s, titleIfUniform) {
    s = String(s || '')
      .replace(/^(?:guest(?:\s+(?:name|no\.?|number))?|name|driver(?:\s+name)?)\s*(?:[:=]|:-|-)?\s*/i, '')
      .replace(/^(?:ka\s+naam|naam)\s+/i, '')
      .replace(/\s+(?:hai|hain)$/i, '')
      .replace(/^[\s,;:\-–—.]+|[\s,;:\-–—.]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!s) return '';
    if (titleIfUniform && (s === s.toUpperCase() || s === s.toLowerCase())) {
      return s.split(' ').map(function (w) {
        return w.toLowerCase() === 'ji' ? 'ji' : titleWord(w);
      }).join(' ');
    }
    if (s === s.toUpperCase() && s.length > 2) {
      return s.split(' ').map(function (w) {
        return w.toLowerCase() === 'ji' ? 'ji' : titleWord(w);
      }).join(' ');
    }
    return s;
  }

  function cleanGuestCandidate(s) {
    s = String(s || '')
      .replace(/^(?:aaj|kal|parso|parson|today|tomorrow|subah|shaam|sham|raat|dopahar|morning|evening|night)\s+/i, '')
      .replace(/^(?:guest(?:\s+(?:name|no\.?|number))?|name)\s*(?:[:=]|:-|-)?\s*/i, '')
      .replace(/\s+ko$/i, '');
    return cleanPersonName(s, false);
  }

  var PLATE_RE = /\b([A-Za-z]{2})\s*-?\s*(\d{1,2})\s*-?\s*([A-Za-z]{1,3})\s*-?\s*(\d{4})\b/;

  function cleanCar(value) {
    var s = String(value || '')
      .replace(/^(?:car|gadi|vehicle)(?:\s+(?:no\.?|number|name))?\s*(?:[:=]|:-|-)?\s*/i, '')
      .replace(/\s+(?:hai|hain)$/i, '')
      .replace(/^[\s,;:\-–—.]+|[\s,;:\-–—.]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!s) return '';
    var plate = s.match(PLATE_RE);
    if (plate) {
      var plateText = plate[1].toUpperCase() + plate[2] + ' ' +
        plate[3].toUpperCase() + ' ' + plate[4];
      var before = s.slice(0, plate.index).trim();
      var after = s.slice(plate.index + plate[0].length).trim();
      var model = '';
      var afterWords = after.split(/\s+/).filter(Boolean);
      for (var i = 0; i < afterWords.length && i < 2; i++) {
        var w = afterWords[i].replace(/[^A-Za-z]/g, '');
        if (!w || FILLER_WORDS[w.toLowerCase()] ||
            /^(?:pickup|drop|driver|contact|number|train|time|se|ko|am|pm)$/i.test(w)) break;
        model += (model ? ' ' : '') + (CAR_MODELS[w.toLowerCase()] || titleWord(w));
      }
      if (!model && before) {
        var beforeWords = before.split(/\s+/).filter(Boolean);
        var last = beforeWords[beforeWords.length - 1].replace(/[^A-Za-z]/g, '');
        if (CAR_MODELS[last.toLowerCase()]) model = CAR_MODELS[last.toLowerCase()];
      }
      return model ? plateText + ' ' + model : plateText;
    }
    return s.split(' ').map(function (w) {
      if (/[A-Za-z]/.test(w) && /\d/.test(w)) return w.toUpperCase();
      if (/^[A-Za-z]{1,2}$/.test(w)) return w.toUpperCase();
      return CAR_MODELS[w.toLowerCase()] || titleWord(w);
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
    if (/\b(day after tomorrow|parso|parson)\b/.test(t)) return addDays(today, 2);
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

  /* ---------------- Phone helpers ---------------- */
  var PHONE_RE = /(?:\+?91[\s\-]?)?(?:\d{5}[\s\-]\d{5}|\d{10})/g;

  function normalizePhoneDigits(value) {
    var digits = String(value || '').replace(/\D/g, '');
    if (digits.length === 12 && digits.indexOf('91') === 0) digits = digits.slice(2);
    else if (digits.length === 11 && digits.charAt(0) === '0') digits = digits.slice(1);
    return digits;
  }

  function findPhone(text) {
    PHONE_RE.lastIndex = 0;
    var m;
    while ((m = PHONE_RE.exec(text)) !== null) {
      var before = m.index > 0 ? text.charAt(m.index - 1) : '';
      var after = text.charAt(m.index + m[0].length) || '';
      if (/\d/.test(before) || /\d/.test(after)) continue;
      if (normalizePhoneDigits(m[0]).length !== 10) continue;
      return { value: m[0].replace(/[\s\-]/g, ''), raw: m[0],
               index: m.index, length: m[0].length };
    }
    return null;
  }

  function removeRange(text, index, length) {
    return (text.slice(0, index) + ' ' + text.slice(index + length))
      .replace(/\s+/g, ' ')
      .replace(/\s*,\s*,/g, ',')
      .replace(/^\s*,\s*|\s*,\s*$/g, '')
      .trim();
  }

  function tidyLine(line) {
    return String(line || '')
      .replace(/\s+/g, ' ')
      .replace(/\s*,\s*,/g, ',')
      .replace(/^\s*[,;:\-–—]+\s*|\s*[,;]+\s*$/g, '')
      .trim();
  }

  /* Segment label nikaalo: line ki shuruaat ya comma ke baad wala
   * "Label - value" hissa. Return { value, cleaned } ya null. */
  function extractSegment(line, labelPattern, requireSeparator) {
    var sep = requireSeparator
      ? '\\s*(?:[:=]|:-|-)\\s*'
      : '\\s*(?:[:=]|:-|-|\\s)\\s*';
    var re = new RegExp('(^|,)\\s*(?:' + labelPattern + ')' + sep + '([^,]*)', 'i');
    var m = line.match(re);
    if (!m) return null;
    var value = (m[2] || '').trim();
    var cleaned = tidyLine(line.slice(0, m.index) + ' ' +
      line.slice(m.index + m[0].length));
    return { value: value, cleaned: cleaned };
  }

  function isFillerValue(value) {
    var v = String(value || '').trim().toLowerCase();
    return !v || /^(?:karna|karo|hai|hain|chhodna|lena|uthana|le\s+jana)(?:\s+(?:karna|karo|hai|hain|do))*$/.test(v);
  }

  function parseBlock(block, today) {
    var trip = {
      guest_name: '', contact: '', adults: 1, children: 0,
      pickup: '', drop_location: '', date: '', time: '', train_time: '',
      driver: '', driver_contact: '', car: '', status: 'not_assigned', notes: ''
    };
    var lines = block.split(/\n/).map(function (l) { return l.trim(); }).filter(Boolean);

    /* Pehle poora block dekh lo: labelled guest contact / driver
     * contact / guest naam pehle se pata ho to bare "NAME - number"
     * line sahi jagah jati hai, chahe wo contact line se pehle aaye.
     * Guest contact wahi hai jo Contact/Mobile/Phone/Number label par
     * hai; dusra alag number driver ka hai. */
    var prescan = block;
    var m = prescan.match(/(?:^|[,\n])\s*(?:contact|mobile|phone|number|whatsapp)(?:\s+(?:no\.?|number))?\s*(?:[:=]|:-|-)?\s*(\+?[\d][\d\s\-]{8,}\d)/i);
    if (m) {
      var p = findPhone(m[1]);
      if (p) trip.contact = p.value;
    }
    m = prescan.match(/(?:^|[,\n])\s*driver\s*(?:contact|no\.?|number|mobile|phone)\s*(?:[:=]|:-|-)?\s*(\+?[\d][\d\s\-]{8,}\d)/i);
    if (m) {
      var dp = findPhone(m[1]);
      if (dp) trip.driver_contact = dp.value;
    }
    m = prescan.match(/(?:^|[,\n])\s*(?:guest(?:\s+(?:name|no\.?|number))?|name)\s*(?:[:=]|:-|-)\s*([^,\n]+)/i);
    if (m) trip.guest_name = cleanGuestCandidate(m[1]);

    var semanticParts = [];

    function assignPhone(phone) {
      var digits = normalizePhoneDigits(phone.value);
      if (!digits) return;
      if (trip.contact && normalizePhoneDigits(trip.contact) === digits) return;
      if (trip.driver_contact &&
          normalizePhoneDigits(trip.driver_contact) === digits) return;
      if (!trip.contact) trip.contact = phone.value;
      else if (!trip.driver_contact) trip.driver_contact = phone.value;
    }

    lines.forEach(function (raw) {
      var line = tidyLine(raw.replace(/\s+/g, ' '));
      if (!line || /^[-=*_]{2,}$/.test(line)) return;

      /* Train time sabse pehle, trip time se alag. */
      var trainRe = /\btrain(?:\s+time)?\s*(?:[:=]|:-|-)?\s*(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.|baje|bje)?)/i;
      var tm = line.match(trainRe);
      if (tm && /\d/.test(tm[1])) {
        var tt = parseTimeToken(tm[1] + ' ' + line);
        if (tt && !trip.train_time) trip.train_time = tt;
        line = tidyLine(line.replace(trainRe, ' '));
        if (!line) return;
      }

      /* Car: labelled segment, warna plate pattern kahin bhi. */
      var carSeg = extractSegment(line,
        '(?:car|gadi|vehicle)(?:\\s+(?:no\\.?|number|name))?', false);
      if (carSeg && !isFillerValue(carSeg.value)) {
        if (!trip.car) trip.car = cleanCar(carSeg.value);
        line = carSeg.cleaned;
        if (!line) return;
      } else {
        var plate = line.match(PLATE_RE);
        if (plate) {
          var afterText = line.slice(plate.index + plate[0].length);
          var modelMatch = afterText.match(/^\s+([A-Za-z]{3,})(?:\s+([A-Za-z]{3,}))?/);
          var removeLen = plate[0].length;
          var carText = plate[0];
          if (modelMatch) {
            var w1 = modelMatch[1].toLowerCase();
            if (!FILLER_WORDS[w1] &&
                !/^(?:pickup|drop|driver|contact|number|train|time|se|ko|am|pm)$/.test(w1)) {
              carText += ' ' + modelMatch[1];
              removeLen += modelMatch[0].indexOf(modelMatch[1]) + modelMatch[1].length;
              if (modelMatch[2] && CAR_MODELS[modelMatch[2].toLowerCase()]) {
                carText += ' ' + modelMatch[2];
                removeLen = plate[0].length + modelMatch[0].length;
              }
            }
          }
          var beforeWords = line.slice(0, plate.index).trim().split(/\s+/);
          var beforeWord = beforeWords[beforeWords.length - 1] || '';
          if (CAR_MODELS[beforeWord.toLowerCase()]) {
            carText = beforeWord + ' ' + carText;
          }
          if (!trip.car) trip.car = cleanCar(carText);
          line = removeRange(line, plate.index, removeLen);
          if (!line) return;
        }
      }

      /* Driver contact label, phir driver label (naam + number). */
      var dcSeg = extractSegment(line,
        'driver\\s*(?:contact|no\\.?|number|mobile|phone)', false);
      if (dcSeg) {
        var dcp = findPhone(dcSeg.value);
        if (dcp && !trip.driver_contact) trip.driver_contact = dcp.value;
        line = dcSeg.cleaned;
        if (!line) return;
      }
      var driverSeg = extractSegment(line, 'driver(?:\\s+name)?', false);
      if (driverSeg && !isFillerValue(driverSeg.value)) {
        var dPhone = findPhone(driverSeg.value);
        var dName = driverSeg.value;
        if (dPhone) {
          if (!trip.driver_contact) trip.driver_contact = dPhone.value;
          dName = removeRange(dName, dPhone.index, dPhone.length);
        }
        dName = cleanPersonName(dName.replace(/[,;]+/g, ' '), true);
        if (dName && !trip.driver) trip.driver = dName;
        line = driverSeg.cleaned;
        if (!line) return;
      }

      /* Guest contact label. */
      var contactSeg = extractSegment(line,
        '(?:contact|mobile|phone|number|whatsapp)(?:\\s+(?:no\\.?|number))?', false);
      if (contactSeg) {
        var cp = findPhone(contactSeg.value);
        if (cp && !trip.contact) trip.contact = cp.value;
        else if (cp) assignPhone(cp);
        line = contactSeg.cleaned;
        if (!line) return;
      }

      /* Date: aaj/kal/parso ya likhi hui date. */
      line = extractDate(line, today, trip);
      if (!line) return;

      /* Pax: plus log, adults/log, bacche/children. */
      line = extractPax(line, trip);
      if (!line) return;

      /* Guest naam label ("Guest no - Rakesh jain" bhi). */
      var guestSeg = extractSegment(line,
        '(?:guest(?:\\s+(?:name|no\\.?|number))?|name)', true) ||
        extractSegment(line, 'guest(?:\\s+(?:name|no\\.?|number))?', false);
      if (guestSeg && !isFillerValue(guestSeg.value)) {
        if (!trip.guest_name) {
          trip.guest_name = cleanGuestCandidate(guestSeg.value);
        }
        line = guestSeg.cleaned;
        if (!line) return;
      }

      /* Trip time (train time upar nikal chuka hai). */
      line = extractTime(line, trip);
      if (!line) return;

      /* Pickup / drop label. "pickup karna hai" jaisi boli label nahi hai. */
      var pickSeg = extractSegment(line,
        '(?:pick\\s*up|pickup)(?:\\s+(?:from|at|location|point))?', false);
      if (pickSeg && !isFillerValue(pickSeg.value)) {
        setRouteValue(trip, 'pickup', pickSeg.value);
        line = pickSeg.cleaned;
        if (!line) return;
      }
      var dropSeg = extractSegment(line,
        'drop(?:\\s+(?:to|at|location|point))?', false);
      if (dropSeg && !isFillerValue(dropSeg.value)) {
        setRouteValue(trip, 'drop_location', dropSeg.value);
        line = dropSeg.cleaned;
        if (!line) return;
      }

      /* Bare "NAME - number" / "NAME number" segment.
       * Guest contact pehle se pata hai (label se) ya guest naam pata
       * hai aur naam alag hai, to ye driver hai. Warna pehla number
       * guest ka hai. Dusra alag number hamesha driver ka. */
      line = extractBareNamePhone(line, trip, assignPhone);
      if (!line) return;

      /* Bache hue phone number: pehla guest ka, dusra driver ka. */
      var phone;
      while ((phone = findPhone(line)) !== null) {
        assignPhone(phone);
        line = removeRange(line, phone.index, phone.length);
        if (!line) return;
      }

      semanticParts.push(line);
    });

    /* Bachi hui boli: guest/route samjho. */
    var notes = [];
    semanticParts.join(', ').split(',').forEach(function (segment) {
      segment = tidyLine(segment);
      if (!segment) return;
      if (parseSemanticSegment(segment, trip)) return;
      var cleaned = segment
        .replace(/^(?:time|date|samay|pax|contact|driver|car|guest|name)\s*(?:[:=]|:-|-)?\s*$/i, '')
        .trim();
      if (cleaned && !isFillerValue(cleaned)) notes.push(cleaned);
    });
    if (notes.length) trip.notes = notes.join(' ');

    /* "Gaurav + 4" naam me reh gaya ho to bhi plus samjho. */
    var plus = trip.guest_name.match(/\+\s*(\d+)/);
    if (plus) {
      trip.adults = 1 + parseInt(plus[1], 10);
      trip.guest_name = cleanGuestCandidate(
        trip.guest_name.replace(/\+\s*\d+\s*(?:log|adults?)?/i, ''));
    }

    if (!trip.date) trip.date = today;
    if (trip.driver && trip.status === 'not_assigned') trip.status = 'assigned';

    var missing = [];
    if (!trip.guest_name) missing.push('guest_name');
    if (!trip.time) missing.push('time');
    if (!trip.pickup && !trip.drop_location) missing.push('place');
    trip.incomplete = missing.length > 0;
    trip.missing = missing;
    return trip;
  }

  function setRouteValue(trip, field, value) {
    var v = stripPlaceFiller(String(value || ''));
    if (!v) return;
    var route = v.match(/^(.+?)\s+(?:se|to|->|→)\s+(.+)$/i);
    if (route && field === 'pickup') {
      if (!trip.pickup) trip.pickup = cleanPlace(route[1]);
      if (!trip.drop_location) trip.drop_location = cleanPlace(route[2]);
      return;
    }
    if (!trip[field]) trip[field] = cleanPlace(v);
  }

  function extractDate(line, today, trip) {
    var patterns = [
      { re: /\b(?:day after tomorrow|parso|parson)\b/i, days: 2 },
      { re: /\b(?:kal|tomorrow)\b/i, days: 1 },
      { re: /\b(?:aaj|today)\b/i, days: 0 }
    ];
    for (var i = 0; i < patterns.length; i++) {
      var m = line.match(patterns[i].re);
      if (m) {
        if (!trip.date) trip.date = addDays(today, patterns[i].days);
        return tidyLine(line.replace(patterns[i].re, ' ')
          .replace(/\bdate\s*(?:[:=]|:-|-)?\s*/i, ' '));
      }
    }
    var dateRes = [
      /\b\d{4}-\d{1,2}-\d{1,2}\b/,
      /\b\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?\b/,
      /\b\d{1,2}(?:st|nd|rd|th)?[\s\-]+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/i,
      /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[\s\-]+\d{1,2}(?:st|nd|rd|th)?\b/i
    ];
    for (var j = 0; j < dateRes.length; j++) {
      var dm = line.match(dateRes[j]);
      if (dm) {
        var parsed = parseDateInText(dm[0], today);
        if (parsed) {
          if (!trip.date) trip.date = parsed;
          return tidyLine(line.replace(dateRes[j], ' ')
            .replace(/\bdate\s*(?:[:=]|:-|-)?\s*/i, ' '));
        }
      }
    }
    return tidyLine(line.replace(/^\s*date\s*(?:[:=]|:-|-)\s*/i, ''));
  }

  function extractPax(line, trip) {
    var plus = line.match(/\bplus\s*(\d+)\s*(?:log|adults?|people|persons?)?\b/i) ||
               line.match(/\+\s*(\d+)\s*(?:log|adults?|people|persons?)?\b/i);
    if (plus) {
      trip.adults = 1 + parseInt(plus[1], 10);
      line = tidyLine(line.replace(plus[0], ' '));
    }
    var ch = line.match(/(\d+)\s*(?:bacche|bachche|bachcha|baccha|children|child|kids?)\b/i);
    if (ch) {
      trip.children = parseInt(ch[1], 10);
      line = tidyLine(line.replace(ch[0], ' '));
    }
    if (!plus) {
      var ad = line.match(/(\d+)\s*(?:adults?|log|people|persons?|bade|aadmi)\b/i);
      if (ad) {
        trip.adults = parseInt(ad[1], 10);
        line = tidyLine(line.replace(ad[0], ' '));
      }
    } else {
      /* Plus ke saath alag se likha adults count dohra na gin lo. */
      line = tidyLine(line.replace(
        /\d+\s*(?:adults?|log|people|persons?|bade|aadmi)\b/i, ' '));
    }
    return tidyLine(line.replace(/^\s*pax\s*(?:[:=]|:-|-)?\s*/i, ''));
  }

  function extractTime(line, trip) {
    /* "Time 9" label wala bina am/pm ke bhi chalega. */
    var label = line.match(/\b(?:time|samay|pickup time|drop time|pick up time)\s*(?:[:=]|:-|-)?\s*(\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.|baje|bje)?)/i);
    if (label && /\d/.test(label[1])) {
      var lt = parseTimeToken(label[1] + ' ' + line);
      if (lt && !trip.time) trip.time = lt;
      line = tidyLine(line.replace(label[0], ' '));
    }
    var re = /\b(subah|shaam|sham|raat|dopahar|morning|evening|night)?\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|baje|bje)?\b/gi;
    var cleaned = line.replace(re, function (whole, cue, h, min, ap) {
      if (!cue && !min && !ap) return whole;
      if (+h > 23 || (min && +min > 59)) return whole;
      if (!trip.time) {
        trip.time = parseTimeToken(whole + ' ' + line);
      }
      return ' ';
    });
    return tidyLine(cleaned
      .replace(/\b(?:time|samay)\s*(?:[:=]|:-|-)?\s*$/i, ''));
  }

  function extractBareNamePhone(line, trip, assignPhone) {
    var segments = line.split(',');
    var kept = [];
    segments.forEach(function (segment) {
      var seg = tidyLine(segment);
      if (!seg) return;
      var phone = findPhone(seg);
      if (!phone) { kept.push(seg); return; }
      var namePart = tidyLine(
        (seg.slice(0, phone.index) + ' ' +
         seg.slice(phone.index + phone.length))
          .replace(/\s*[-:]\s*$/, ''));
      var nameLike = /^[A-Za-z][A-Za-z .']{0,50}$/.test(namePart) &&
        namePart.split(/\s+/).length <= 4 &&
        !/\b(?:pickup|drop|se|ko|train|car|contact|driver|time|date|guest|resort|station|airport|hotel|lonavala|lonvala|panvel|borivali|mumbai|pune|thane|dadar|bandra|andheri|chhodna|karna|hai)\b/i.test(namePart);
      if (!nameLike) { kept.push(seg); return; }
      var digits = normalizePhoneDigits(phone.value);
      var name = cleanPersonName(namePart, true);
      if (trip.contact && normalizePhoneDigits(trip.contact) === digits) {
        if (!trip.guest_name) trip.guest_name = cleanGuestCandidate(namePart);
      } else if (trip.driver_contact &&
                 normalizePhoneDigits(trip.driver_contact) === digits) {
        if (!trip.driver) trip.driver = name;
      } else if (trip.contact) {
        /* Guest number pehle se hai, ye dusra number driver ka hai. */
        if (!trip.driver) trip.driver = name;
        if (!trip.driver_contact) trip.driver_contact = phone.value;
      } else if (trip.guest_name &&
                 name.toLowerCase() !== trip.guest_name.toLowerCase()) {
        if (!trip.driver) trip.driver = name;
        if (!trip.driver_contact) trip.driver_contact = phone.value;
      } else {
        if (!trip.guest_name) trip.guest_name = cleanGuestCandidate(namePart);
        assignPhone(phone);
      }
    });
    return tidyLine(kept.join(', '));
  }

  /* "Magraj ji resort" -> guest "Magraj ji", jagah "Resort".
   * "Rakesh jain Panvel station" -> guest + "Panvel station".
   * Sirf tab, jab guest abhi pata na ho. */
  function splitGuestPlace(text) {
    var words = String(text || '').trim().split(/\s+/).filter(Boolean);
    if (words.length < 2) return null;
    var jiIndex = -1;
    words.forEach(function (w, i) {
      if (w.toLowerCase() === 'ji' && i < words.length - 1) jiIndex = i;
    });
    if (jiIndex >= 0) {
      return { guest: words.slice(0, jiIndex + 1).join(' '),
               place: words.slice(jiIndex + 1).join(' ') };
    }
    var last = words[words.length - 1].toLowerCase();
    if (GENERIC_PLACE_WORDS[last] && words.length >= 3) {
      return { guest: words.slice(0, -2).join(' '),
               place: words.slice(-2).join(' ') };
    }
    if (KNOWN_PLACES[last]) {
      return { guest: words.slice(0, -1).join(' '), place: words[words.length - 1] };
    }
    return null;
  }

  function parseSemanticSegment(segment, trip) {
    var seg = tidyLine(segment);
    if (!seg || isFillerValue(seg)) return true;

    /* "Rakesh jain ko Panvel station se pickup karna hai"
     * "Magraj ji ko resort se Panvel chhodna hai" */
    var m = seg.match(/^(.+?)\s+ko\s+(.+?)\s+se\s+(.+)$/i);
    if (m) {
      if (!trip.guest_name) trip.guest_name = cleanGuestCandidate(m[1]);
      if (!trip.pickup) trip.pickup = cleanPlace(m[2]);
      var rest = stripPlaceFiller(m[3]);
      if (!/^(?:pick\s*up|pickup|lena|uthana)\b/i.test(m[3]) && rest &&
          !trip.drop_location) {
        trip.drop_location = cleanPlace(rest);
      }
      return true;
    }

    /* "Shripal ko Lonavala drop karna hai" /
     * "Rakesh ko Panvel station pickup karna hai" */
    m = seg.match(/^(.+?)\s+ko\s+(.+?)\s+(pick\s*up|pickup|drop|chhodna|chhod\s+do|le\s+jana|lena|uthana)\b/i);
    if (m) {
      if (!trip.guest_name) trip.guest_name = cleanGuestCandidate(m[1]);
      if (/pick|lena|uthana/i.test(m[3])) {
        if (!trip.pickup) trip.pickup = cleanPlace(m[2]);
      } else if (!trip.drop_location) {
        trip.drop_location = cleanPlace(m[2]);
      }
      return true;
    }

    /* Route: "Resort to Panvel", "resort se Borivali",
     * "Panvel station se pickup karna hai" */
    m = seg.match(/^(.+?)\s+(?:se|to|->|→)\s+(.+)$/i);
    if (m && m[1].length <= 60 && m[2].length <= 60) {
      var left = stripPlaceFiller(m[1]);
      var right = stripPlaceFiller(m[2]);
      if (/^(?:pick\s*up|pickup|lena|uthana)\b/i.test(m[2])) {
        var splitPick = !trip.guest_name ? splitGuestPlace(left) : null;
        if (splitPick) {
          trip.guest_name = cleanGuestCandidate(splitPick.guest);
          if (!trip.pickup) trip.pickup = cleanPlace(splitPick.place);
        } else if (!trip.pickup) {
          trip.pickup = cleanPlace(left);
        }
        return true;
      }
      if (right) {
        var splitRoute = !trip.guest_name ? splitGuestPlace(left) : null;
        if (splitRoute) {
          trip.guest_name = cleanGuestCandidate(splitRoute.guest);
          if (!trip.pickup) trip.pickup = cleanPlace(splitRoute.place);
        } else if (!trip.pickup) {
          trip.pickup = cleanPlace(left);
        }
        if (!trip.drop_location) trip.drop_location = cleanPlace(right);
        return true;
      }
    }

    /* "Lonavala drop", "Pushpak ji Lonavala drop",
     * "Panvel station pickup" */
    m = seg.match(/^(.+?)\s+(drop|pickup|pick\s*up)\b/i);
    if (m) {
      var placeText = stripPlaceFiller(m[1]);
      var split = !trip.guest_name ? splitGuestPlace(placeText) : null;
      if (split) {
        trip.guest_name = cleanGuestCandidate(split.guest);
        placeText = split.place;
      }
      if (/pick/i.test(m[2])) {
        if (!trip.pickup) trip.pickup = cleanPlace(placeText);
      } else if (!trip.drop_location) {
        trip.drop_location = cleanPlace(placeText);
      }
      return true;
    }

    /* Sirf jagah likhi hai. */
    var words = seg.split(/\s+/);
    var lastWord = words[words.length - 1].toLowerCase();
    if (KNOWN_PLACES[lastWord] || GENERIC_PLACE_WORDS[lastWord]) {
      if (!trip.drop_location) trip.drop_location = cleanPlace(seg);
      else if (!trip.pickup) trip.pickup = cleanPlace(seg);
      return true;
    }

    /* Sentence ki shuruaat wala naam: "Pushpak ji", "Gaurav". */
    if (!trip.guest_name && words.length <= 4 &&
        /^[A-Za-z][A-Za-z .']*$/.test(seg) &&
        !/\b(?:drop|pickup|train|time|contact|pax|car|driver|se|ko|chhodna|karna|hai)\b/i.test(seg)) {
      trip.guest_name = cleanGuestCandidate(seg);
      return true;
    }

    return false;
  }

  function isGuestStartLine(line) {
    if (/^\s*(?:guest(?:\s+(?:name|no\.?|number))?|name)\s*(?:[:=]|:-|-)/i.test(line)) {
      return true;
    }
    /* Boli wala naya guest: "Magraj ji ko resort se ..." */
    var m = line.match(/^\s*([A-Za-z][A-Za-z .']{0,40}?)\s+ko\s+/i);
    return Boolean(m && m[1].trim().split(/\s+/).length <= 4 &&
      !/\b(?:pickup|drop|train|car|driver|contact)\b/i.test(m[1]));
  }

  /*
   * Parse a rough list into trips.
   * options.today: 'YYYY-MM-DD' used for undated trips (defaults to today).
   * Returns { trips: [...], complete: [...], incomplete: [...] }
   */
  function parseTripText(text, options) {
    options = options || {};
    var today = options.today || todayStr(options.now);
    var blocks = [];
    var current = [];
    String(text || '').split(/\n/).forEach(function (line) {
      var trimmed = line.trim();
      if (!trimmed || /^[-=*_]{2,}$/.test(trimmed)) {
        if (current.length) { blocks.push(current.join('\n')); current = []; }
        return;
      }
      if (current.length && isGuestStartLine(trimmed)) {
        blocks.push(current.join('\n'));
        current = [];
      }
      current.push(line);
    });
    if (current.length) blocks.push(current.join('\n'));
    var trips = blocks.map(function (b) { return parseBlock(b, today); });
    return {
      trips: trips,
      complete: trips.filter(function (t) { return !t.incomplete; }),
      incomplete: trips.filter(function (t) { return t.incomplete; })
    };
  }

  return { parseTripText: parseTripText, parseTimeToken: parseTimeToken, todayStr: todayStr };
});
