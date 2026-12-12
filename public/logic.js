/*
 * Driver / car availability logic.
 * A driver or car assigned to another trip on the same date whose time is
 * within 2 hours of this trip counts as busy; otherwise free.
 * Works in the browser (window.TripLogic) and in Node (require).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TripLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var BUSY_WINDOW_MINUTES = 120;

  function toMinutes(time) {
    if (!time) return null;
    var m = String(time).match(/^(\d{1,2}):(\d{2})/);
    return m ? (+m[1]) * 60 + (+m[2]) : null;
  }

  function knownValues(trips, field) {
    var seen = {};
    (trips || []).forEach(function (t) {
      var v = (t[field] || '').trim();
      if (v) seen[v] = true;
    });
    return Object.keys(seen).sort();
  }

  /*
   * availability(trips, target, field)
   *   trips: all trips; target: {id?, date, time}; field: 'driver' | 'car'
   * Returns { free: [...names], busy: [...names] } for previously used values.
   */
  function availability(trips, target, field) {
    var targetMin = toMinutes(target.time);
    var free = [], busy = [];
    knownValues(trips, field).forEach(function (value) {
      var isBusy = (trips || []).some(function (t) {
        if (t.id != null && target.id != null && String(t.id) === String(target.id)) return false;
        if (t.status === 'Cancelled') return false;
        if ((t[field] || '').trim() !== value) return false;
        if (t.date !== target.date) return false;
        var m = toMinutes(t.time);
        if (m == null || targetMin == null) return false;
        return Math.abs(m - targetMin) < BUSY_WINDOW_MINUTES;
      });
      (isBusy ? busy : free).push(value);
    });
    return { free: free, busy: busy };
  }

  function sortTrips(trips) {
    return (trips || []).slice().sort(function (a, b) {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1;
      return String(a.time || '') < String(b.time || '') ? -1 : 1;
    });
  }

  return { availability: availability, knownValues: knownValues, sortTrips: sortTrips, BUSY_WINDOW_MINUTES: BUSY_WINDOW_MINUTES };
});
