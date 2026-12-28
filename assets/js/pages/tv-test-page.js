/**
 * TV test page: reports what this TV's browser can do.
 * Old-style JavaScript on purpose (see live-channel.js).
 */
(function () {
  'use strict';

  var LOG_KEY = 'quizgame_tv_test_log';
  var CODE_LETTERS = 'BCDFGHJKLMNPQRSTVWXZ';
  var startedAt = Date.now();
  var lastTick = startedAt;
  var longestGap = 0;
  var drops = 0;
  var everConnected = false;
  var wasConnected = false;
  var lastReason = '';
  var log = loadLog();
  var audio = null;
  var speech = window.speechSynthesis;
  var utterance = null; // kept here because Chromium can drop one that nothing refers to
  var link = null;

  function el(id) { return document.getElementById(id); }

  function set(id, text, state) {
    var node = el(id);
    node.textContent = text;
    node.className = state || '';
  }

  /* ---- Log: kept across reloads, in case the TV restarts the page ---- */

  function loadLog() {
    try { return JSON.parse(localStorage.getItem(LOG_KEY)) || []; } catch (e) { return []; }
  }

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function note(text) {
    var d = new Date();
    log.push(pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds()) + '  ' + text);
    log = log.slice(-30);
    try { localStorage.setItem(LOG_KEY, JSON.stringify(log)); } catch (e) {}
    drawLog();
  }

  function drawLog() {
    var list = el('log');
    list.innerHTML = '';
    log.slice(-5).reverse().forEach(function (line) {
      var li = document.createElement('li');
      li.textContent = line;
      list.appendChild(li);
    });
  }

  /* ---- Size: one rem is 1% of the width of a 16:9 picture ---- */

  function resize() {
    var w = window.innerWidth;
    var h = window.innerHeight;
    document.documentElement.style.fontSize = Math.min(w / 100, h / 56.25) + 'px';
    set('screen-size', w + ' × ' + h + ' (pixel ratio ' + (window.devicePixelRatio || 1) + ')');
  }

  function browserName() {
    var ua = navigator.userAgent;
    var chrome = /Chrom(?:e|ium)\/(\d+)/.exec(ua);
    var name = 'Other browser';
    if (/Tizen/i.test(ua)) name = 'Samsung TV';
    else if (/Web0S|webOS/i.test(ua)) name = 'LG TV';
    else if (/Android/i.test(ua)) name = 'Android';
    else if (/Windows/i.test(ua)) name = 'Windows';
    else if (/Macintosh/i.test(ua)) name = 'Mac';
    return name + (chrome ? ', Chromium ' + chrome[1] : '');
  }

  /* ---- Sound ---- */

  function showSound() {
    if (!audio) return set('sound', 'Not supported', 'bad');
    if (audio.state === 'running') set('sound', 'Allowed', 'good');
    else set('sound', 'Needs one press on this page', 'warn');
  }

  function initSound() {
    var Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) {
      try { audio = new Ctx(); audio.onstatechange = showSound; } catch (e) { audio = null; }
    }
    showSound();
  }

  function tone(freq, at) {
    var osc = audio.createOscillator();
    var gain = audio.createGain();
    osc.frequency.value = freq;
    osc.connect(gain);
    gain.connect(audio.destination);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.4, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.35);
    osc.start(at);
    osc.stop(at + 0.4);
  }

  function chime() {
    var t = audio.currentTime;
    tone(523, t);
    tone(659, t + 0.15);
    tone(784, t + 0.3);
  }

  /**
   * from: 'phone' or 'press'. Browsers may block sound until someone presses
   * something on this page. A blocked resume() just waits, so check the result.
   */
  function playSound(from) {
    if (!audio) return note('Sound is not supported');
    if (audio.state !== 'running') audio.resume();
    setTimeout(function () {
      showSound();
      if (audio.state === 'running') {
        chime();
        note('Sound played (' + from + ')');
      } else {
        note('Sound was blocked (' + from + ')');
      }
    }, 300);
  }

  /* ---- Voice: whether the browser can read a question aloud ---- */

  var VOICE_WAIT_MS = 5000;
  var VOICE_TEXT = 'In 1923, jockey Frank Hayes won a horse race despite being what?';

  function canSpeak() { return !!(speech && window.SpeechSynthesisUtterance); }

  function englishVoices() {
    return (speech.getVoices() || []).filter(function (v) { return /^en/i.test(v.lang); });
  }

  /** The list of voices often arrives a moment after the page opens. */
  function showVoice() {
    if (!canSpeak()) return set('voice', 'Not supported', 'bad');
    var all = (speech.getVoices() || []).length;
    var english = englishVoices().length;
    if (english) set('voice', english + ' English, not tested yet', '');
    else set('voice', all ? 'None marked as English: press Test voice' : 'None listed: press Test voice', 'warn');
  }

  function pickVoice() {
    var voices = englishVoices();
    var order = [/^en.IE/i, /^en.GB/i, /^en/i];
    for (var i = 0; i < order.length; i++) {
      for (var j = 0; j < voices.length; j++) if (order[i].test(voices[j].lang)) return voices[j];
    }
    return null;
  }

  /**
   * A browser can accept the text and then stay silent, so only its "started"
   * and "finished" events count, and a person still has to say they heard it.
   */
  function speak(from) {
    if (!canSpeak()) return note('Voice is not supported');
    var u = new SpeechSynthesisUtterance(VOICE_TEXT);
    var voice = pickVoice();
    var name = voice ? voice.name + ' (' + voice.lang + ')' : 'default voice';
    var began = 0;
    utterance = u;
    u.lang = voice ? voice.lang : 'en-GB';
    if (voice) u.voice = voice;

    function finish(text, state) {
      if (utterance !== u) return; // a newer test has taken over
      clearTimeout(timer);
      utterance = null;
      set('voice', text, state);
      note('Voice (' + from + '): ' + text);
    }

    var timer = setTimeout(function () {
      if (began || utterance !== u) return;
      finish('Silent: it never started', 'bad');
      speech.cancel();
    }, VOICE_WAIT_MS);
    u.onstart = function () {
      if (utterance !== u) return;
      began = Date.now();
      set('voice', 'Speaking: ' + name, 'good');
    };
    u.onend = function () {
      var secs = began ? (Date.now() - began) / 1000 : 0;
      // The sentence takes several seconds to say.
      if (secs < 1) finish('Silent: it stopped at once', 'bad');
      else finish('Spoke for ' + Math.round(secs) + ' s, ' + name, 'good');
    };
    u.onerror = function (e) { finish('Failed: ' + (e.error || 'no reason given'), 'bad'); };
    set('voice', 'Starting…', '');
    if (speech.speaking || speech.pending) speech.cancel();
    speech.speak(u);
  }

  function initVoice() {
    showVoice();
    if (canSpeak()) speech.onvoiceschanged = function () { if (!utterance) showVoice(); };
  }

  /* ---- Keeping the screen awake ---- */

  function keepAwake() {
    if (!navigator.wakeLock) return set('awake', 'Not supported: watch for a screensaver', 'warn');
    navigator.wakeLock.request('screen').then(function (lock) {
      set('awake', 'On', 'good');
      lock.addEventListener('release', function () {
        set('awake', 'Released', 'warn');
        note('Screen lock released');
      });
    }, function () {
      set('awake', 'Refused', 'warn');
    });
  }

  /* ---- Views and messages ---- */

  function show(view) {
    el('checks').hidden = view !== 'checks';
    el('sample').hidden = view !== 'sample';
  }

  function flash() {
    var box = el('flash');
    box.className = 'on';
    setTimeout(function () { box.className = ''; }, 400);
  }

  function onMessage(msg) {
    if (msg.type === 'ping') {
      link.send({ type: 'pong', id: msg.id });
      flash();
    } else if (msg.type === 'rtt') {
      set('delay', msg.ms + ' ms there and back', msg.ms < 1000 ? 'good' : 'warn');
      note('Phone signal: ' + msg.ms + ' ms');
    } else if (msg.type === 'view' && (msg.view === 'checks' || msg.view === 'sample')) {
      show(msg.view);
    } else if (msg.type === 'sound') {
      playSound('phone');
    } else if (msg.type === 'voice') {
      speak('phone');
    }
  }

  function onStatus(connected, reason) {
    if (connected) {
      set('live', 'Connected' + (drops ? ', after ' + drops + ' dropped' : ''), 'good');
      note(everConnected ? 'Live updates reconnected' : 'Live updates connected');
      everConnected = true;
    } else {
      set('live', 'Retrying (' + reason + ')', 'bad');
      if (wasConnected) drops++;
      // Repeated failures for the same reason would push everything else off the log.
      if (wasConnected || reason !== lastReason) note('Live updates failed: ' + reason);
    }
    lastReason = reason;
    wasConnected = connected;
  }

  /** Checks ordinary web requests, which the game could fall back on. */
  function checkServer() {
    var cfg = window.QUIZGAME_CONFIG;
    var xhr = new XMLHttpRequest();
    xhr.open('GET', cfg.SUPABASE_URL + '/auth/v1/health?apikey=' + encodeURIComponent(cfg.SUPABASE_ANON_KEY));
    xhr.timeout = 10000;
    xhr.onload = function () {
      set('server', xhr.status === 200 ? 'Reachable' : 'Answered with error ' + xhr.status,
        xhr.status === 200 ? 'good' : 'warn');
    };
    xhr.onerror = xhr.ontimeout = function () { set('server', 'Not reachable', 'bad'); };
    xhr.send();
  }

  function tick() {
    var now = Date.now();
    var gap = Math.round((now - lastTick) / 1000);
    lastTick = now;
    if (gap >= 5) {
      longestGap = Math.max(longestGap, gap);
      note('Page was paused for ' + gap + ' seconds');
    }
    var mins = Math.floor((now - startedAt) / 60000);
    set('uptime', mins + ' min' + (longestGap ? ', longest pause ' + longestGap + ' s' : ', no pauses'),
      longestGap ? 'warn' : 'good');
  }

  /* ---- Room code: kept in the address, so a refresh returns to it ---- */

  function roomCode() {
    var found = /[?&]code=([A-Z]{4})\b/.exec(location.search);
    if (found) return found[1];
    var code = '';
    for (var i = 0; i < 4; i++) {
      code += CODE_LETTERS.charAt(Math.floor(Math.random() * CODE_LETTERS.length));
    }
    history.replaceState(null, '', location.pathname + '?code=' + code);
    return code;
  }

  function drawQr(url) {
    var qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    el('qr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
  }

  function start() {
    var code = roomCode();
    var phoneUrl = location.href.replace(/[^\/]*([?#].*)?$/, '') + 'tv-test-phone.html?code=' + code;

    resize();
    window.addEventListener('resize', resize);
    set('browser', browserName());
    el('code').textContent = code;
    el('agent').textContent = navigator.userAgent;
    drawQr(phoneUrl);
    note('Page opened');
    initSound();
    initVoice();
    keepAwake();
    tick();
    setInterval(tick, 1000);

    document.addEventListener('visibilitychange', function () {
      note(document.hidden ? 'Page hidden' : 'Page visible again');
      if (!document.hidden) keepAwake();
    });

    el('btn-sound').onclick = function () { playSound('press'); };
    el('btn-voice').onclick = function () { speak('press'); };
    el('btn-sample').onclick = function () { show('sample'); };
    el('btn-back').onclick = function () { show('checks'); };
    el('btn-clear').onclick = function () { log = []; note('Log cleared'); };
    el('btn-full').onclick = function () {
      var root = document.documentElement;
      var request = root.requestFullscreen || root.webkitRequestFullscreen;
      if (!request) return note('Full screen is not supported');
      var result = request.call(root);
      if (result && result.catch) result.catch(function () { note('Full screen was refused'); });
    };

    checkServer();
    link = LiveChannel.open('quizgame-tv-test:' + code, onMessage, onStatus);
    if (!link) {
      set('live', 'Not supported by this browser', 'bad');
      note('This browser has no WebSocket support');
    }
  }

  start();
})();
