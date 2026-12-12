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
    nextTrip: nextTrip
  };
});
