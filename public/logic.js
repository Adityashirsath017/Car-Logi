/*
 * Shared trip logic: driver/car availability, duplicate detection,
 * status handling, urgency and next-trip calculation.
 * Works in the browser (window.TripLogic) and in Node (require), so the
 * client-side duplicate pre-check and the server-side check in lib/db.js
 * use exactly the same rules.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TripLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var BUSY_WINDOW_MINUTES = 120;
  var URGENT_WINDOW_MINUTES = 15;

  function toMinutes(time) {
    if (!time) return null;
    var m = String(time).match(/^(\d{1,2}):(\d{2})/);
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  }

  /* ---------------- Status ----------------
   * Canonical stored values: not_assigned, assigned, en_route,
   * picked_up, done, cancelled. Purane display values ('Not assigned',
   * 'Assigned', 'Done', 'Cancelled') bhi samjhe jate hain, taaki live
   * database ke purane records bina migration ke chalte rahein. */
  var STATUS_LABELS = {
    not_assigned: 'Not assigned',
    assigned: 'Assigned',
    en_route: 'Gadi nikli',
    picked_up: 'Pickup ho gaya',
    done: 'Complete',
    cancelled: 'Cancelled'
  };

  function statusKey(status) {
    var s = String(status == null ? '' : status).trim().toLowerCase()
      .replace(/[\s-]+/g, '_');
    if (s === 'not_assigned' || s === 'unassigned' || s === '') return 'not_assigned';
    if (s === 'assigned') return 'assigned';
    if (s === 'en_route' || s === 'gadi_nikli' || s === 'on_the_way') return 'en_route';
    if (s === 'picked_up' || s === 'pickup_ho_gaya' || s === 'pickedup') return 'picked_up';
    if (s === 'done' || s === 'complete' || s === 'completed') return 'done';
    if (s === 'cancelled' || s === 'canceled' || s === 'cancel') return 'cancelled';
    return 'not_assigned';
  }

  function statusLabel(status) {
    return STATUS_LABELS[statusKey(status)];
  }

  function isFinished(trip) {
    var s = statusKey(trip && trip.status);
    return s === 'done' || s === 'cancelled';
  }

  /* Dashboard tabs: active trips "Trips" me, Complete wali "Complete"
   * tab me, Cancelled wali "Cancelled" tab me. Teeno tab selected
   * date ke hisaab se hain, taaki date navigation hamesha saaf rahe.
   * Trips time ke hisaab se aage (purani pehle), Complete/Cancelled
   * nayi pehle. */
  function tabForStatus(status) {
    var s = statusKey(status);
    if (s === 'done') return 'complete';
    if (s === 'cancelled') return 'cancelled';
    return 'trips';
  }

  function tripsForTab(trips, tab, selectedDate) {
    var wanted = tab === 'complete' || tab === 'cancelled' ? tab : 'trips';
    var filtered = (trips || []).filter(function (t) {
      return (!selectedDate || t.date === selectedDate) &&
        tabForStatus(t.status) === wanted;
    });
    var sorted = sortTrips(filtered);
    return wanted === 'trips' ? sorted : sorted.reverse();
  }

  function tabCounts(trips, selectedDate) {
    return {
      trips: tripsForTab(trips, 'trips', selectedDate).length,
      complete: tripsForTab(trips, 'complete', selectedDate).length,
      cancelled: tripsForTab(trips, 'cancelled', selectedDate).length
    };
  }

  /* Card par aage badhne wala ek-tap button: Gadi nikli -> Pickup ho
   * gaya -> Complete. Done/Cancelled par aage kuch nahi. */
  function nextStatus(status) {
    var s = statusKey(status);
    if (s === 'not_assigned' || s === 'assigned') return 'en_route';
    if (s === 'en_route') return 'picked_up';
    if (s === 'picked_up') return 'done';
    return null;
  }

  /* Driver milne par sirf Not assigned -> Assigned hota hai.
   * en_route / picked_up / done kabhi peeche nahi jata. */
  function statusAfterDriverAssign(status, driver) {
    var s = statusKey(status);
    if (driver && String(driver).trim() && s === 'not_assigned') return 'assigned';
    return s;
  }

  /* Dashboard card par "Driver select karo" chips kab dikhen:
   * driver assign ho gaya ho to bilkul nahi (badalna ho to Edit se),
   * Complete/Cancelled par bhi nahi. Sirf bina driver wali active
   * trip par ek chhota "Driver assign karo" toggle button aata hai,
   * tap karne par chips khulte hain. Isse dashboard saaf rehta hai. */
  function driverSelectMode(trip) {
    if (!trip || isFinished(trip)) return 'hidden';
    if (trip.driver && String(trip.driver).trim()) return 'hidden';
    return 'toggle';
  }

  /* ---------------- Duplicate detection ----------------
   * Unique pehchan SIRF phone number hai. Same normalized phone number
   * pehle se kisi non-cancelled trip par hai to nayi entry duplicate hai,
   * chahe date, time, naam, route, train ya car kuch bhi ho.
   * Alag guest (alag number) same date/time/train/route, hatta ki same
   * car me bhi hamesha chalega.
   * Cancelled trip duplicate nahi maani jati, taaki cancel ke baad wahi
   * number dobara book ho sake. Phone khaali ho to duplicate check nahi
   * hota (pehchan hi nahi hai). */
  function normalizePhone(contact) {
    var digits = String(contact == null ? '' : contact).replace(/\D/g, '');
    if (digits.length === 12 && digits.indexOf('91') === 0) digits = digits.slice(2);
    else if (digits.length === 11 && digits.charAt(0) === '0') digits = digits.slice(1);
    return digits;
  }

  function normalizePlace(place) {
    return String(place == null ? '' : place).trim().toLowerCase()
      .replace(/\s+/g, ' ');
  }

  function normalizeTime(time) {
    var m = String(time == null ? '' : time).trim().match(/^(\d{1,2}):(\d{2})/);
    if (!m) return String(time == null ? '' : time).trim();
    var h = String(+m[1]);
    if (h.length < 2) h = '0' + h;
    return h + ':' + m[2];
  }

  function duplicateKey(trip) {
    if (!trip) return '';
    return normalizePhone(trip.contact);
  }

  /* existingTrip ke against incomingTrip duplicate hai ya nahi.
   * Sirf phone number dekha jata hai. Existing trip cancelled ho to
   * re-booking allowed hai; existing non-cancelled ho to incoming ka
   * status/date/time/route kuch bhi ho, duplicate hai. */
  function isDuplicateTrip(existingTrip, incomingTrip) {
    if (!existingTrip || !incomingTrip) return false;
    if (statusKey(existingTrip.status) === 'cancelled') return false;
    var key = duplicateKey(existingTrip);
    return Boolean(key) && key === duplicateKey(incomingTrip);
  }

  /* Kisi dusri non-cancelled trip par ye number pehle se hai to wo trip
   * return karo. Update ke time apni khud ki trip excludeId se chhodi
   * jati hai, taaki apna number rakhna hamesha chale. */
  function findPhoneConflict(existingTrips, contact, excludeId) {
    var phone = normalizePhone(contact);
    if (!phone) return null;
    var trips = existingTrips || [];
    for (var i = 0; i < trips.length; i++) {
      var trip = trips[i];
      if (excludeId != null && trip.id != null &&
          String(trip.id) === String(excludeId)) continue;
      if (statusKey(trip.status) === 'cancelled') continue;
      if (duplicateKey(trip) === phone) return trip;
    }
    return null;
  }

  /* incoming trips ko existing ke against baanto: { fresh, duplicates }.
   * Ek hi batch ke andar same number ki baaki copies bhi duplicate hain
   * (pehli fresh, baaki duplicate), chahe unki date/time alag ho.
   * Batch ki cancelled entry number ko block nahi karti. duplicates me
   * har entry { trip, existingId, existingName } hai. */
  function partitionDuplicates(existingTrips, incomingTrips) {
    var pool = (existingTrips || []).filter(function (t) {
      return statusKey(t.status) !== 'cancelled';
    }).slice();
    var fresh = [];
    var duplicates = [];
    (incomingTrips || []).forEach(function (trip) {
      var match = findPhoneConflict(pool, trip && trip.contact, null);
      if (match) {
        duplicates.push({
          trip: trip,
          existingId: match.id != null ? match.id : null,
          existingName: match.guest_name || ''
        });
      } else {
        fresh.push(trip);
        if (statusKey(trip && trip.status) !== 'cancelled') pool.push(trip);
      }
    });
    return { fresh: fresh, duplicates: duplicates };
  }

  /* ---------------- Time / urgency / next trip ---------------- */

  function tripDateTime(trip) {
    if (!trip || !trip.date || !trip.time) return null;
    var d = new Date(trip.date + 'T' + normalizeTime(trip.time) + ':00');
    return isNaN(d.getTime()) ? null : d;
  }

  /* urgency(trip, now) -> { level, minutesUntil }
   * level: 'urgent' (agle 15 minute me), 'overdue' (time nikal gaya,
   * complete nahi hui), 'normal', ya 'none' (done/cancelled/no time). */
  function urgency(trip, now) {
    if (!trip || isFinished(trip)) return { level: 'none', minutesUntil: null };
    var when = tripDateTime(trip);
    if (!when) return { level: 'none', minutesUntil: null };
    var diffMin = (when.getTime() - (now || new Date()).getTime()) / 60000;
    if (diffMin < 0) return { level: 'overdue', minutesUntil: diffMin };
    if (diffMin <= URGENT_WINDOW_MINUTES) {
      return { level: 'urgent', minutesUntil: diffMin };
    }
    return { level: 'normal', minutesUntil: diffMin };
  }

  function urgentTrips(trips, now) {
    return sortTrips((trips || []).filter(function (t) {
      var level = urgency(t, now).level;
      return level === 'urgent' || level === 'overdue';
    }));
  }

  /* Agli pending trip: pichhle 24 ghante ke andar ki overdue trip sabse
   * pehle (wo sabse urgent hai), warna aane wali sabse pehli trip. */
  function nextTrip(trips, now) {
    now = now || new Date();
    var pending = sortTrips((trips || []).filter(function (t) {
      return !isFinished(t) && tripDateTime(t);
    }));
    var overdue = pending.filter(function (t) {
      var diff = tripDateTime(t).getTime() - now.getTime();
      return diff < 0 && diff >= -24 * 60 * 60000;
    });
    if (overdue.length) return overdue[0];
    var upcoming = pending.filter(function (t) {
      return tripDateTime(t).getTime() >= now.getTime();
    });
    return upcoming.length ? upcoming[0] : null;
  }

  /* ---------------- Availability ---------------- */

  function knownValues(trips, field) {
    var seen = {};
    (trips || []).forEach(function (t) {
      var v = (t[field] || '').trim();
      if (v) seen[v] = true;
    });
    return Object.keys(seen).sort();
  }

  /* Driver naam -> uska sabse taaza known contact number, taaki chip
   * se driver assign karte hi uska number bhi card par aa jaye. */
  function knownDriverContacts(trips) {
    var map = {};
    sortTrips(trips || []).forEach(function (t) {
      var driver = (t.driver || '').trim();
      var contact = (t.driver_contact || '').trim();
      if (driver && contact) map[driver] = contact;
    });
    return map;
  }

  /*
   * availability(trips, target, field)
   *   trips: all trips; target: {id?, date, time}; field: 'driver' | 'car'
   * Returns { free, shared, busy } for previously used values.
   * shared: wahi driver/car usi date+time par pehle se ek guest ke saath
   * hai — ek car me 2-3 guest ja sakte hain, isliye shared assign
   * hamesha allowed hai, ye sirf jaankari hai, rok nahi.
   * busy: aas-paas ke time (2 ghante ke andar, alag time) par trip hai.
   * Dono hi haal me assign karna kabhi roka nahi jata.
   */
  function availability(trips, target, field) {
    var targetMin = toMinutes(target.time);
    var free = [], shared = [], busy = [];
    knownValues(trips, field).forEach(function (value) {
      var isShared = false, isBusy = false;
      (trips || []).forEach(function (t) {
        if (t.id != null && target.id != null && String(t.id) === String(target.id)) return;
        if (statusKey(t.status) === 'cancelled') return;
        if ((t[field] || '').trim() !== value) return;
        if (t.date !== target.date) return;
        var m = toMinutes(t.time);
        if (m == null || targetMin == null) return;
        if (m === targetMin) isShared = true;
        else if (Math.abs(m - targetMin) < BUSY_WINDOW_MINUTES) isBusy = true;
      });
      if (isShared) shared.push(value);
      else if (isBusy) busy.push(value);
      else free.push(value);
    });
    return { free: free, shared: shared, busy: busy };
  }

  /* ---------------- Driver master list ----------------
   * Driver/car ki master list: naam, contact, dusra (alt) contact,
   * car, active. Assign karte time ek tap me teeno (naam, number,
   * car) trip par lag jate hain. Driver kabhi delete nahi hota,
   * active=false karne se wo assign list se hat jata hai par
   * management list me rehta hai. */

  function driverActive(driver) {
    return Boolean(driver) && driver.active !== false &&
      driver.active !== 'false' && driver.active !== 0;
  }

  function sortDrivers(drivers) {
    return (drivers || []).slice().sort(function (a, b) {
      var na = String(a.name || '').trim().toLowerCase();
      var nb = String(b.name || '').trim().toLowerCase();
      if (na !== nb) return na < nb ? -1 : 1;
      var ca = normalizePhone(a.contact), cb = normalizePhone(b.contact);
      return ca < cb ? -1 : ca > cb ? 1 : 0;
    });
  }

  function activeDrivers(drivers) {
    return sortDrivers((drivers || []).filter(driverActive));
  }

  /* Driver ke saare number (contact + alt_contact), normalized. */
  function driverPhones(driver) {
    if (!driver) return [];
    return [normalizePhone(driver.contact), normalizePhone(driver.alt_contact)]
      .filter(Boolean);
  }

  /* Naya/edit hota driver kisi dusre driver se number par takrata hai
   * to wo dusra driver return karo. Contact aur alt_contact dono
   * check hote hain, inactive driver bhi (record maujood hai).
   * Apni khud ki entry excludeId se chhodi jati hai. */
  function findDriverConflict(drivers, contact, altContact, excludeId) {
    var phones = [normalizePhone(contact), normalizePhone(altContact)]
      .filter(Boolean);
    if (!phones.length) return null;
    var list = drivers || [];
    for (var i = 0; i < list.length; i++) {
      var d = list[i];
      if (excludeId != null && d.id != null &&
          String(d.id) === String(excludeId)) continue;
      var theirs = driverPhones(d);
      for (var j = 0; j < phones.length; j++) {
        if (theirs.indexOf(phones[j]) >= 0) return d;
      }
    }
    return null;
  }

  /* Trip par laga driver master list ke is driver se milta hai ya
   * nahi: number (contact/alt) ya naam (case-insensitive) ya car. */
  function tripMatchesDriver(trip, driver) {
    if (!trip || !driver) return false;
    var tripPhone = normalizePhone(trip.driver_contact);
    if (tripPhone && driverPhones(driver).indexOf(tripPhone) >= 0) return true;
    var tripName = String(trip.driver || '').trim().toLowerCase();
    var name = String(driver.name || '').trim().toLowerCase();
    if (tripName && name && tripName === name) return true;
    var tripCar = String(trip.car || '').trim().toLowerCase();
    var car = String(driver.car || '').trim().toLowerCase();
    return Boolean(tripCar && car && tripCar === car);
  }

  /*
   * driverAvailability(drivers, trips, target)
   *   target: {id?, date, time}
   * Har ACTIVE driver ke liye { driver, state } naam ke order me.
   * state: 'shared' wahi driver/car usi date+time par pehle se hai
   * (2-3 guest ek car me chal sakte hain, assign allowed hai),
   * 'busy' paas ke time (2 ghante ke andar, alag time) par trip hai,
   * warna 'free'. Kisi bhi state me assign roka nahi jata, ye sirf
   * jaankari hai. Inactive driver list me aata hi nahi.
   */
  function driverAvailability(drivers, trips, target) {
    var targetMin = toMinutes(target && target.time);
    return activeDrivers(drivers).map(function (driver) {
      var isShared = false, isBusy = false;
      (trips || []).forEach(function (t) {
        if (t.id != null && target && target.id != null &&
            String(t.id) === String(target.id)) return;
        if (statusKey(t.status) === 'cancelled') return;
        if (!tripMatchesDriver(t, driver)) return;
        if (!target || t.date !== target.date) return;
        var m = toMinutes(t.time);
        if (m == null || targetMin == null) return;
        if (m === targetMin) isShared = true;
        else if (Math.abs(m - targetMin) < BUSY_WINDOW_MINUTES) isBusy = true;
      });
      return {
        driver: driver,
        state: isShared ? 'shared' : isBusy ? 'busy' : 'free'
      };
    });
  }

  /* Text se parse hue driver ko master list se milao: pehle number
   * (contact/alt) se, phir naam se (sirf active driver). */
  function matchMasterDriver(drivers, parsed) {
    if (!parsed) return null;
    var phone = normalizePhone(parsed.driver_contact);
    var name = String(parsed.driver || '').trim().toLowerCase();
    var list = activeDrivers(drivers);
    if (phone) {
      for (var i = 0; i < list.length; i++) {
        if (driverPhones(list[i]).indexOf(phone) >= 0) return list[i];
      }
    }
    if (name) {
      for (var j = 0; j < list.length; j++) {
        if (String(list[j].name || '').trim().toLowerCase() === name) {
          return list[j];
        }
      }
    }
    return null;
  }

  /* Parse hue trip me master list se khaali driver detail bhar do:
   * naam, number ya car jo khaali hai wahi bharta hai, text me likhi
   * detail kabhi overwrite nahi hoti. Naya object return hota hai. */
  function applyMasterDriver(trip, drivers) {
    var out = Object.assign({}, trip);
    var master = matchMasterDriver(drivers, out);
    if (!master) return out;
    if (!String(out.driver || '').trim()) out.driver = master.name || '';
    if (!String(out.driver_contact || '').trim()) {
      out.driver_contact = master.contact || '';
    }
    if (!String(out.car || '').trim()) out.car = master.car || '';
    return out;
  }

  /* ---------------- WhatsApp share message ----------------
   * Card se ek tap me WhatsApp khulta hai, message pehle se bhara
   * hua: driver ko customer ki detail, customer ko driver ki detail.
   * Khaali field wali line message me aati hi nahi. */

  var MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /* '2026-12-12' -> '12 Dec 2026' */
  function fmtDateShort(dateStr) {
    var m = String(dateStr == null ? '' : dateStr)
      .match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return String(dateStr || '').trim();
    return (+m[3]) + ' ' + MONTH_NAMES[(+m[2]) - 1] + ' ' + m[1];
  }

  /* '20:30' -> '8:30 PM' */
  function fmtTime12(time) {
    var m = String(time == null ? '' : time).trim()
      .match(/^(\d{1,2}):(\d{2})/);
    if (!m) return String(time || '').trim();
    var h = +m[1];
    var ap = h >= 12 ? 'PM' : 'AM';
    return (h % 12 || 12) + ':' + m[2] + ' ' + ap;
  }

  /* wa.me ke liye number: '91' + 10 digit. +91/spaces/0 wala format
   * chalega. Sahi 10 digit number na ho to null, taaki toota hua
   * redirect na khule. */
  function waNumber(contact) {
    var digits = normalizePhone(contact);
    return /^\d{10}$/.test(digits) ? '91' + digits : null;
  }

  function waLink(contact, message) {
    var number = waNumber(contact);
    if (!number) return null;
    return 'https://wa.me/' + number + '?text=' +
      encodeURIComponent(message || '');
  }

  function cleanVal(v) {
    return String(v == null ? '' : v).trim();
  }

  /* 'Pushpak ji' par 'ji' dobara nahi lagta. */
  function withJi(name) {
    var n = cleanVal(name);
    if (!n) return '';
    return /(^|\s)ji$/i.test(n) ? n : n + ' ji';
  }

  function paxText(trip) {
    var adults = parseInt(trip && trip.adults, 10) || 0;
    var children = parseInt(trip && trip.children, 10) || 0;
    var parts = [];
    if (adults) parts.push(adults + (adults === 1 ? ' Adult' : ' Adults'));
    if (children) {
      parts.push(children + (children === 1 ? ' Child' : ' Children'));
    }
    return parts.join(', ');
  }

  /* Driver ko bhejne wala message: customer ki detail, simple
   * English me (owner ki requirement, Hinglish nahi). */
  function buildDriverMessage(trip) {
    trip = trip || {};
    var lines = [];
    var driver = cleanVal(trip.driver);
    lines.push(driver
      ? 'Hello ' + withJi(driver) + ', you have a trip.'
      : 'Hello ji, you have a trip.');
    if (cleanVal(trip.guest_name)) lines.push('Guest: ' + cleanVal(trip.guest_name));
    if (cleanVal(trip.contact)) lines.push('Mobile: ' + cleanVal(trip.contact));
    if (cleanVal(trip.pickup)) lines.push('Pickup: ' + cleanVal(trip.pickup));
    if (cleanVal(trip.drop_location)) lines.push('Drop: ' + cleanVal(trip.drop_location));
    var when = [fmtDateShort(trip.date), fmtTime12(trip.time)]
      .filter(Boolean).join(', ');
    if (when) lines.push('Date/Time: ' + when);
    if (paxText(trip)) lines.push('Passengers: ' + paxText(trip));
    if (cleanVal(trip.train_time)) {
      lines.push('Train: ' + fmtTime12(trip.train_time));
    }
    if (cleanVal(trip.car)) lines.push('Car: ' + cleanVal(trip.car));
    lines.push('Please reach on time.');
    return lines.join('\n');
  }

  /* Customer ko bhejne wala message: driver ki detail, simple
   * English me (owner ki requirement, Hinglish nahi). */
  function buildCustomerMessage(trip) {
    trip = trip || {};
    var lines = [];
    var guest = cleanVal(trip.guest_name);
    lines.push(guest
      ? 'Hello ' + withJi(guest) + ', your car is booked.'
      : 'Hello ji, your car is booked.');
    if (cleanVal(trip.driver)) lines.push('Driver: ' + cleanVal(trip.driver));
    if (cleanVal(trip.driver_contact)) {
      lines.push('Driver Mobile: ' + cleanVal(trip.driver_contact));
    }
    if (cleanVal(trip.car)) lines.push('Car No: ' + cleanVal(trip.car));
    if (cleanVal(trip.pickup)) lines.push('Pickup: ' + cleanVal(trip.pickup));
    var when = [fmtDateShort(trip.date), fmtTime12(trip.time)]
      .filter(Boolean).join(', ');
    if (when) lines.push('Date/Time: ' + when);
    if (cleanVal(trip.drop_location)) {
      lines.push('Drop: ' + cleanVal(trip.drop_location));
    }
    lines.push('Please call the driver if you need anything.');
    return lines.join('\n');
  }

  /* Hamesha date, phir time ke hisaab se. Same time par purani entry
   * pehle (created_at, phir id), taaki live refresh par order na hile. */
  function sortTrips(trips) {
    return (trips || []).slice().sort(function (a, b) {
      var ka = (a.date || '') + ' ' + normalizeTime(a.time);
      var kb = (b.date || '') + ' ' + normalizeTime(b.time);
      if (ka !== kb) return ka < kb ? -1 : 1;
      var ca = String(a.created_at || ''), cb = String(b.created_at || '');
      if (ca !== cb) return ca < cb ? -1 : 1;
      var ia = String(a.id == null ? '' : a.id), ib = String(b.id == null ? '' : b.id);
      return ia < ib ? -1 : ia > ib ? 1 : 0;
    });
  }

  return {
    availability: availability,
    knownValues: knownValues,
    knownDriverContacts: knownDriverContacts,
    sortTrips: sortTrips,
    BUSY_WINDOW_MINUTES: BUSY_WINDOW_MINUTES,
    URGENT_WINDOW_MINUTES: URGENT_WINDOW_MINUTES,
    STATUS_LABELS: STATUS_LABELS,
    statusKey: statusKey,
    statusLabel: statusLabel,
    isFinished: isFinished,
    tabForStatus: tabForStatus,
    tripsForTab: tripsForTab,
    tabCounts: tabCounts,
    nextStatus: nextStatus,
    statusAfterDriverAssign: statusAfterDriverAssign,
    driverSelectMode: driverSelectMode,
    normalizePhone: normalizePhone,
    normalizePlace: normalizePlace,
    normalizeTime: normalizeTime,
    duplicateKey: duplicateKey,
    isDuplicateTrip: isDuplicateTrip,
    findPhoneConflict: findPhoneConflict,
    partitionDuplicates: partitionDuplicates,
    tripDateTime: tripDateTime,
    urgency: urgency,
    urgentTrips: urgentTrips,
    nextTrip: nextTrip,
    driverActive: driverActive,
    sortDrivers: sortDrivers,
    activeDrivers: activeDrivers,
    driverPhones: driverPhones,
    findDriverConflict: findDriverConflict,
    tripMatchesDriver: tripMatchesDriver,
    driverAvailability: driverAvailability,
    matchMasterDriver: matchMasterDriver,
    applyMasterDriver: applyMasterDriver,
    fmtDateShort: fmtDateShort,
    fmtTime12: fmtTime12,
    waNumber: waNumber,
    waLink: waLink,
    buildDriverMessage: buildDriverMessage,
    buildCustomerMessage: buildCustomerMessage
  };
});
