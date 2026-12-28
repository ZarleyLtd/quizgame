/**
 * Live channel over Supabase Realtime, using a plain WebSocket.
 *
 * supabase-js is not used here because it crashes on loading in browsers
 * without globalThis (before Chromium 71), which includes some TVs.
 * Old-style JavaScript on purpose.
 */
(function (global) {
  'use strict';

  var JOIN_LIMIT_MS = 10000;  // give up on an attempt that has not joined by then
  var RETRY_MS = 3000;        // wait between attempts
  var BEAT_MS = 15000;        // heartbeat; two missed replies mean the link is dead

  /**
   * onMessage(payload); onStatus(connected, reason), where reason explains a failure.
   * Returns null if the browser has no WebSocket support.
   */
  function open(name, onMessage, onStatus) {
    var cfg = global.QUIZGAME_CONFIG;
    if (!global.WebSocket) return null;

    var topic = 'realtime:' + name;
    var url = cfg.SUPABASE_URL.replace(/^http/, 'ws') +
      '/realtime/v1/websocket?vsn=1.0.0&apikey=' + encodeURIComponent(cfg.SUPABASE_ANON_KEY);
    var socket = null;
    var connected = false;
    var ref = 0;
    var changedAt = 0;   // when the current attempt or wait began
    var lastReply = 0;
    var lastBeat = 0;

    function push(toTopic, event, payload) {
      ref++;
      socket.send(JSON.stringify({ topic: toTopic, event: event, payload: payload, ref: String(ref) }));
    }

    function fail(reason) {
      var old = socket;
      socket = null;
      connected = false;
      changedAt = Date.now();
      if (old) { try { old.close(); } catch (e) {} }
      onStatus(false, reason);
    }

    function connect() {
      var mine;
      changedAt = Date.now();
      try {
        mine = socket = new WebSocket(url);
      } catch (e) {
        return fail('could not open: ' + e.message);
      }
      mine.onopen = function () {
        if (mine !== socket) return mine.close();
        push(topic, 'phx_join', {
          config: { broadcast: { ack: false, self: false }, presence: { key: '' }, postgres_changes: [] }
        });
      };
      mine.onmessage = function (event) {
        if (mine !== socket) return;
        var msg;
        try { msg = JSON.parse(event.data); } catch (e) { return; }
        lastReply = Date.now();
        if (msg.topic !== topic) return;
        if (msg.event === 'phx_reply' && !connected) {
          if (msg.payload.status === 'ok') {
            connected = true;
            lastBeat = Date.now();
            onStatus(true, '');
          } else {
            fail('join refused');
          }
        } else if (msg.event === 'broadcast') {
          onMessage(msg.payload.payload || {});
        } else if (msg.event === 'phx_error' || msg.event === 'phx_close') {
          fail('channel closed by the server');
        }
      };
      mine.onclose = function (event) {
        if (mine === socket) fail('closed, code ' + event.code);
      };
    }

    connect();
    // Runs for as long as the page is open. A TV must never give up.
    setInterval(function () {
      var now = Date.now();
      if (!socket) {
        if (now - changedAt >= RETRY_MS) connect();
      } else if (!connected) {
        if (now - changedAt >= JOIN_LIMIT_MS) fail('no reply in ' + JOIN_LIMIT_MS / 1000 + ' seconds');
      } else if (now - lastBeat >= BEAT_MS) {
        if (now - lastReply >= BEAT_MS * 2) return fail('connection went quiet');
        lastBeat = now;
        push('phoenix', 'heartbeat', {});
      }
    }, 1000);

    return {
      send: function (payload) {
        if (!connected) return false;
        push(topic, 'broadcast', { type: 'broadcast', event: 'msg', payload: payload });
        return true;
      }
    };
  }

  global.LiveChannel = { open: open };
})(window);
