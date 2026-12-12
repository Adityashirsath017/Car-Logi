/*
 * Upcoming bookings PDF export.
 * Self-contained: koi CDN/library nahi, haath se bana minimal PDF
 * (built-in Helvetica). Browser me window.TripPdf, Node me require,
 * taaki filter + PDF generation dono test ho sakein.
 *
 * Upcoming = active trips (Assign nahi / Assigned / Gadi nikli /
 * Pickup ho gaya), date aaj ya aage, saari dates. Aaj ki trip ka time
 * nikal gaya ho par complete na hui ho to wo bhi aayegi, "(time ho
 * gaya)" mark ke saath. Done/Cancelled aur purani date wali nahi.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TripPdf = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ACTIVE_STATUSES = {
    not_assigned: 'Assign nahi hua',
    assigned: 'Assigned',
    en_route: 'Gadi nikli',
    picked_up: 'Pickup ho gaya'
  };

  function statusKey(status) {
    var s = String(status == null ? '' : status).trim().toLowerCase()
      .replace(/[\s-]+/g, '_');
    if (s === 'assigned') return 'assigned';
    if (s === 'en_route' || s === 'gadi_nikli' || s === 'on_the_way') return 'en_route';
    if (s === 'picked_up' || s === 'pickup_ho_gaya' || s === 'pickedup') return 'picked_up';
    if (s === 'done' || s === 'complete' || s === 'completed') return 'done';
    if (s === 'cancelled' || s === 'canceled' || s === 'cancel') return 'cancelled';
    return 'not_assigned';
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function dateStr(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function normalizeTime(time) {
    var m = String(time == null ? '' : time).trim().match(/^(\d{1,2}):(\d{2})/);
    return m ? pad2(+m[1]) + ':' + m[2] : '';
  }

  function fmtTime(time) {
    var t = normalizeTime(time);
    if (!t) return 'Time nahi';
    var h = +t.slice(0, 2);
    var ap = h >= 12 ? 'PM' : 'AM';
    return (h % 12 || 12) + ':' + t.slice(3) + ' ' + ap;
  }

  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var DAYS_FULL = ['Sunday', 'Monday', 'Tuesday', 'Wednesday',
    'Thursday', 'Friday', 'Saturday'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function fmtDate(ds) {
    var m = String(ds || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return String(ds || '');
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    return DAYS[d.getDay()] + ', ' + (+m[3]) + ' ' + MONTHS[+m[2] - 1] + ' ' + m[1];
  }

  /* Date heading ke liye: "12 Dec 2026, Saturday" */
  function fmtDateLong(ds) {
    var m = String(ds || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return String(ds || '');
    var d = new Date(+m[1], +m[2] - 1, +m[3]);
    return (+m[3]) + ' ' + MONTHS[+m[2] - 1] + ' ' + m[1] + ', ' +
      DAYS_FULL[d.getDay()];
  }

  function fmtGenerated(now) {
    return fmtDate(dateStr(now)) + ', ' +
      fmtTime(pad2(now.getHours()) + ':' + pad2(now.getMinutes()));
  }

  function pdfFilename(now) {
    return 'guest-bookings-' + dateStr(now || new Date()) + '.pdf';
  }

  /* ---------------- Upcoming filter + grouping ---------------- */

  function isOverdue(trip, now) {
    var t = normalizeTime(trip && trip.time);
    if (!trip || !t || trip.date !== dateStr(now)) return false;
    var when = new Date(trip.date + 'T' + t + ':00');
    return !isNaN(when.getTime()) && when.getTime() < now.getTime();
  }

  function upcomingBookings(trips, now) {
    now = now || new Date();
    var today = dateStr(now);
    return (trips || []).filter(function (t) {
      if (!t || !t.date || t.date < today) return false;
      return Object.prototype.hasOwnProperty.call(
        ACTIVE_STATUSES, statusKey(t.status));
    }).slice().sort(function (a, b) {
      var ka = a.date + ' ' + (normalizeTime(a.time) || '99:99');
      var kb = b.date + ' ' + (normalizeTime(b.time) || '99:99');
      if (ka !== kb) return ka < kb ? -1 : 1;
      var ca = String(a.created_at || ''), cb = String(b.created_at || '');
      if (ca !== cb) return ca < cb ? -1 : 1;
      var ia = String(a.id == null ? '' : a.id);
      var ib = String(b.id == null ? '' : b.id);
      return ia < ib ? -1 : ia > ib ? 1 : 0;
    }).map(function (t) {
      var copy = {};
      Object.keys(t).forEach(function (k) { copy[k] = t[k]; });
      copy._overdue = isOverdue(t, now);
      copy._statusLabel = ACTIVE_STATUSES[statusKey(t.status)];
      return copy;
    });
  }

  function groupByDate(bookings) {
    var groups = [];
    (bookings || []).forEach(function (t) {
      var last = groups[groups.length - 1];
      if (!last || last.date !== t.date) {
        last = { date: t.date, trips: [] };
        groups.push(last);
      }
      last.trips.push(t);
    });
    return groups;
  }

  /* ---------------- Text safai + wrap ----------------
   * Helvetica (WinAnsi) sirf Latin text le sakta hai. Aam symbols ko
   * ASCII me badlo, baaki non-Latin characters hata do, crash kabhi
   * nahi. Naam/jagah Latin me type hoti hai, isliye ye kaafi hai. */
  function sanitizeText(value) {
    return String(value == null ? '' : value)
      .replace(/→/g, '->')
      .replace(/[–—]/g, '-')
      .replace(/[‘’]/g, "'")
      .replace(/[“”]/g, '"')
      .replace(/•/g, '-')
      .replace(/₹/g, 'Rs.')
      .replace(/…/g, '...')
      .replace(/[^\x20-\x7E]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function wrapText(text, maxChars) {
    var words = sanitizeText(text).split(' ').filter(Boolean);
    if (!words.length) return [''];
    var lines = [];
    var line = '';
    words.forEach(function (word) {
      /* Bahut lamba ek shabd (bina space) tod do, page se bahar na jaye */
      while (word.length > maxChars) {
        if (line) { lines.push(line); line = ''; }
        lines.push(word.slice(0, maxChars));
        word = word.slice(maxChars);
      }
      if (!line) line = word;
      else if ((line + ' ' + word).length <= maxChars) line += ' ' + word;
      else { lines.push(line); line = word; }
    });
    if (line) lines.push(line);
    return lines;
  }

  function paxText(t) {
    var adults = parseInt(t.adults, 10);
    var children = parseInt(t.children, 10);
    if (isNaN(adults)) adults = 1;
    if (isNaN(children)) children = 0;
    return adults + ' Adult' + (children ? ', ' + children + ' Child' : '');
  }

  /* Ek booking = saaf labelled block. Har field hamesha dikhta hai,
   * khaali ho to "-" ya "assign nahi", taaki kuch missing na lage.
   * Driver, staff ya family, koi bhi bina samjhaye padh sake. */
  function fieldItems(label, value) {
    var text = label + ': ' + (value && String(value).trim() ? value : '-');
    return wrapText(text, 90).map(function (physical, w) {
      return { kind: 'line', text: physical, size: 11, indent: w ? 18 : 10 };
    });
  }

  function bookingBlockItems(t, index) {
    var items = [];
    wrapText((index + 1) + '. ' + (t.guest_name || 'Guest'), 70)
      .forEach(function (physical, w) {
        items.push({ kind: 'line', text: physical, size: 13,
          bold: true, indent: w ? 18 : 0, guest: true });
      });
    items = items.concat(fieldItems('Mobile', t.contact));
    items = items.concat(fieldItems('Date',
      fmtDateLong(t.date).replace(/, [A-Za-z]+$/, '') +
      '  |  Time: ' + fmtTime(t.time) +
      (t._overdue ? ' (time ho gaya)' : '')));
    items = items.concat(fieldItems('Pickup', t.pickup));
    items = items.concat(fieldItems('Drop', t.drop_location));
    items = items.concat(fieldItems('Pax', paxText(t)));
    items = items.concat(fieldItems('Train',
      t.train_time ? fmtTime(t.train_time) : '-'));
    items = items.concat(fieldItems('Driver',
      t.driver && String(t.driver).trim() ? t.driver : '- (assign nahi)'));
    items = items.concat(fieldItems('Driver Mobile', t.driver_contact));
    items = items.concat(fieldItems('Car', t.car));
    items = items.concat(fieldItems('Status', t._statusLabel));
    /* Print karke paper par assign karne ke liye haath se likhne ki
     * jagah. System me driver/car assign hai to wahi value in lines
     * par pehle se print hogi, nahi to line khaali rahegi. */
    items.push({ kind: 'dotted' });
    var carAssigned = t.car && String(t.car).trim();
    var driverAssigned = t.driver && String(t.driver).trim();
    var driverMobileAssigned = t.driver_contact &&
      String(t.driver_contact).trim();
    items.push({ kind: 'write', size: 11, indent: 10,
      text: 'Car No: ' + (carAssigned ? t.car : '______________________________') });
    items.push({ kind: 'write', size: 11, indent: 10,
      text: 'Driver Name: ' +
        (driverAssigned ? t.driver : '____________________') +
        '  |  Driver Mobile: ' +
        (driverMobileAssigned ? t.driver_contact : '____________________') });
    items.push({ kind: 'sep' });
    return items;
  }

  /* ---------------- Minimal PDF writer ----------------
   * A4 portrait, Helvetica + Helvetica-Bold, multi-page, footer me
   * "Page X of Y". Content stream uncompressed hai (chhoti file,
   * har phone/PDF reader par chalti hai). Saara text ASCII hai,
   * isliye byte offsets seedhe string length se milte hain. */
  var PAGE_W = 595, PAGE_H = 842, MARGIN = 36;
  var TOP = PAGE_H - MARGIN, BOTTOM = MARGIN + 22;

  function escapePdfText(text) {
    return sanitizeText(text)
      .replace(/\\/g, '\\\\')
      .replace(/\(/g, '\\(')
      .replace(/\)/g, '\\)');
  }

  /* Layout groups: header, phir har date heading aur har booking
   * block apna group, taaki booking block page par aadha na tute. */
  function layoutGroups(bookings, now) {
    var groups = [[
      { kind: 'title', text: 'Guest Car Logistics - Upcoming Bookings', bold: true, size: 17 },
      { kind: 'meta', text: 'Generated: ' + fmtGenerated(now) +
          '   |   Total upcoming bookings: ' + bookings.length, size: 10.5 },
      { kind: 'sep' }
    ]];
    if (!bookings.length) {
      groups.push([{ kind: 'line', text: 'Koi upcoming booking nahi hai.', size: 11 }]);
      return groups;
    }
    var today = dateStr(now);
    var tomorrow = dateStr(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
    var index = 0;
    groupByDate(bookings).forEach(function (group) {
      var tag = group.date === today ? ' (Aaj)'
        : group.date === tomorrow ? ' (Kal)' : '';
      groups.push([
        { kind: 'gap' },
        { kind: 'date', bold: true, size: 14,
          text: fmtDateLong(group.date) + tag + '  -  ' + group.trips.length +
            (group.trips.length === 1 ? ' booking' : ' bookings') }
      ]);
      group.trips.forEach(function (t) {
        groups.push(bookingBlockItems(t, index));
        index++;
      });
    });
    return groups;
  }

  function itemHeight(item) {
    if (item.kind === 'sep') return 13;
    if (item.kind === 'dotted') return 12;
    if (item.kind === 'write') return 24; /* haath se likhne ki unchai */
    if (item.kind === 'gap') return 10;
    if (item.kind === 'title') return 27;
    if (item.kind === 'meta') return 17;
    if (item.kind === 'date') return 25;
    if (item.guest) return 20;
    return 15.5;
  }

  function groupHeight(group) {
    return group.reduce(function (sum, item) {
      return sum + itemHeight(item);
    }, 0);
  }

  /* Booking block poora ek page par rakho; block page se bada ho
   * (bahut lambi jagah) tabhi line-by-line todo. Date heading akeli
   * page ke neeche na reh jaye, isliye uske saath agli booking ki
   * jagah bhi dekho. */
  function paginate(groups) {
    var pages = [[]];
    var y = TOP;
    function newPage() { pages.push([]); y = TOP; }
    groups.forEach(function (group, gi) {
      var h = groupHeight(group);
      var isDateHeading = group.some(function (i) { return i.kind === 'date'; });
      var need = h;
      if (isDateHeading && groups[gi + 1]) {
        var nextH = groupHeight(groups[gi + 1]);
        need += nextH <= TOP - BOTTOM ? nextH : 60;
      }
      if (y - need < BOTTOM && pages[pages.length - 1].length) newPage();
      group.forEach(function (item) {
        var ih = itemHeight(item);
        if (y - ih < BOTTOM && pages[pages.length - 1].length) newPage();
        pages[pages.length - 1].push({ item: item, y: y });
        y -= ih;
      });
    });
    return pages;
  }

  function pageContent(page, pageNo, totalPages) {
    var out = [];
    page.forEach(function (entry) {
      var item = entry.item, y = entry.y;
      if (item.kind === 'sep') {
        out.push('0.82 0.85 0.88 RG 0.7 w ' + MARGIN + ' ' + (y - 3) +
          ' m ' + (PAGE_W - MARGIN) + ' ' + (y - 3) + ' l S');
        return;
      }
      if (item.kind === 'dotted') {
        out.push('0.6 0.65 0.7 RG 0.7 w [2 3] 0 d ' + MARGIN + ' ' + (y - 4) +
          ' m ' + (PAGE_W - MARGIN) + ' ' + (y - 4) + ' l S [] 0 d');
        return;
      }
      if (item.kind === 'gap' || !item.text) return;
      var x = MARGIN + (item.indent || 0);
      var baseline = y - (item.size || 10);
      out.push('0.09 0.13 0.16 rg BT /' + (item.bold ? 'F2' : 'F1') + ' ' +
        item.size + ' Tf ' + x + ' ' + baseline.toFixed(1) + ' Td (' +
        escapePdfText(item.text) + ') Tj ET');
    });
    var footer = 'Page ' + pageNo + ' of ' + totalPages;
    var fx = (PAGE_W - footer.length * 5) / 2;
    out.push('0.45 0.5 0.55 rg BT /F1 9 Tf ' + fx.toFixed(1) + ' ' +
      (MARGIN - 6) + ' Td (' + footer + ') Tj ET');
    return out.join('\n');
  }

  function buildPdf(bookings, now) {
    var pages = paginate(layoutGroups(bookings, now));
    var objects = [];
    function addObject(body) { objects.push(body); return objects.length; }

    var catalogId = 1, pagesId = 2, fontId = 3, boldId = 4;
    objects[catalogId - 1] = '<< /Type /Catalog /Pages ' + pagesId + ' 0 R >>';
    objects[fontId - 1] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    objects[boldId - 1] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';

    var pageIds = [];
    pages.forEach(function (page, i) {
      var content = pageContent(page, i + 1, pages.length);
      var contentId = addObject('<< /Length ' + content.length + ' >>\nstream\n' +
        content + '\nendstream');
      var pageId = addObject('<< /Type /Page /Parent ' + pagesId +
        ' 0 R /MediaBox [0 0 ' + PAGE_W + ' ' + PAGE_H +
        '] /Resources << /Font << /F1 ' + fontId + ' 0 R /F2 ' + boldId +
        ' 0 R >> >> /Contents ' + contentId + ' 0 R >>');
      pageIds.push(pageId);
    });
    objects[pagesId - 1] = '<< /Type /Pages /Kids [' +
      pageIds.map(function (id) { return id + ' 0 R'; }).join(' ') +
      '] /Count ' + pageIds.length + ' >>';

    var pdf = '%PDF-1.4\n';
    var offsets = [0];
    objects.forEach(function (body, i) {
      offsets[i + 1] = pdf.length;
      pdf += (i + 1) + ' 0 obj\n' + body + '\nendobj\n';
    });
    var xrefAt = pdf.length;
    pdf += 'xref\n0 ' + (objects.length + 1) + '\n';
    pdf += '0000000000 65535 f \n';
    for (var i = 1; i <= objects.length; i++) {
      var off = String(offsets[i]);
      while (off.length < 10) off = '0' + off;
      pdf += off + ' 00000 n \n';
    }
    pdf += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root ' +
      catalogId + ' 0 R >>\nstartxref\n' + xrefAt + '\n%%EOF';

    var bytes = new Uint8Array(pdf.length);
    for (var j = 0; j < pdf.length; j++) bytes[j] = pdf.charCodeAt(j) & 0xff;
    return bytes;
  }

  function buildUpcomingPdf(trips, now) {
    now = now || new Date();
    return buildPdf(upcomingBookings(trips, now), now);
  }

  return {
    upcomingBookings: upcomingBookings,
    groupByDate: groupByDate,
    buildUpcomingPdf: buildUpcomingPdf,
    buildPdf: buildPdf,
    pdfFilename: pdfFilename,
    sanitizeText: sanitizeText,
    wrapText: wrapText,
    fmtTime: fmtTime,
    fmtDate: fmtDate,
    fmtDateLong: fmtDateLong
  };
});
