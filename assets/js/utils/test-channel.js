/**
 * Live link between the TV test page and the phone test page.
 * Uses a Realtime broadcast channel, so it needs no database tables.
 * Written in old-style JavaScript because TV browsers can be years out of date.
 */
(function (global) {
  'use strict';

  var RETRY_MS = 10000;

  /** Returns null if the live library did not load in this browser. */
  function open(code, onMessage, onStatus) {
    var cfg = global.QUIZGAME_CONFIG;
    if (!global.supabase || !global.supabase.createClient) return null;

    var client = null;
    var channel = null;
    var connected = false;
    var attempt = 0;
    var attemptAt = 0;

    /**
     * Every attempt uses a brand new client. Rejoining on the old one can hang
     * for good if its socket stalled while opening.
     */
    function join() {
      var mine = ++attempt;
      attemptAt = Date.now();
      if (client) client.realtime.disconnect();
      client = global.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
          storageKey: 'quizgame-live-' + mine
        }
      });
      channel = client.channel('quizgame-tv-test:' + code);
      channel.on('broadcast', { event: 'msg' }, function (packet) {
        if (mine === attempt) onMessage(packet.payload || {});
      });
      channel.subscribe(function (status) {
        if (mine !== attempt) return;
        connected = status === 'SUBSCRIBED';
        onStatus(connected);
      });
    }

    join();
    // Keep trying for as long as the page is open. A TV must never give up.
    setInterval(function () {
      if (!connected && Date.now() - attemptAt >= RETRY_MS) join();
    }, 1000);

    return {
      send: function (payload) {
        if (!connected) return false;
        channel.send({ type: 'broadcast', event: 'msg', payload: payload });
        return true;
      }
    };
  }

  global.TestChannel = { open: open };
})(window);
