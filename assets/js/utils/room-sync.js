/**
 * Keeps one screen in step with its room: fetches on each live signal, and checks regularly
 * in case a signal is missed. Old-style JavaScript: the TV page uses this.
 */
(function (global) {
  'use strict';

  var GRACE_MS = 1600; // the server waits this long after a deadline before moving on

  /**
   * opts: code, load() → Promise of a view, onView(view), onError(error),
   *       pollMs(view, connected), spreadMs (random delay after a signal, so phones don't all call at once)
   */
  function start(opts) {
    var view = null;
    var busy = false;
    var again = false;
    var stopped = false;
    var connected = false;
    var lastTry = 0;
    var offset = 0;

    function now() { return Date.now() + offset; }

    function accept(next) {
      if (stopped || !next || !next.version) return;
      if (view && next.version < view.version) return; // an older reply that arrived late
      offset = next.now - Date.now();
      view = next;
      // A drawing fault must not stop later updates, so report it without breaking the cycle.
      try { opts.onView(view); } catch (e) { setTimeout(function () { throw e; }, 0); }
    }

    function refresh() {
      if (stopped) return;
      if (busy) { again = true; return; }
      busy = true;
      lastTry = Date.now();
      opts.load().then(accept, function (e) { if (!stopped) opts.onError(e); }).then(function () {
        busy = false;
        if (again) { again = false; refresh(); }
      });
    }

    LiveChannel.open('quizgame:' + opts.code, function () {
      setTimeout(refresh, Math.random() * (opts.spreadMs || 0));
    }, function (isConnected) {
      if (isConnected && !connected) refresh();
      connected = isConnected;
    });

    setInterval(function () {
      if (document.hidden) return;
      var wait = opts.pollMs(view, connected);
      if (view && view.deadline && now() > view.deadline + GRACE_MS) wait = Math.min(wait, 1500);
      if (Date.now() - lastTry >= wait) refresh();
    }, 500);

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) refresh();
    });
    refresh();

    return { refresh: refresh, accept: accept, now: now, stop: function () { stopped = true; } };
  }

  global.RoomSync = { start: start };
})(window);
