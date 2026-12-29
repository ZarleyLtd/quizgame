/** Reads text aloud with the browser's own voice. Old-style JavaScript: the TV page uses this. */
(function (global) {
  'use strict';

  var speech = global.speechSynthesis;
  var START_WAIT_MS = 5000;
  var current = null; // also keeps the utterances alive: some browsers drop them, and their events, partway

  function able() { return !!(speech && global.SpeechSynthesisUtterance); }

  function pickVoice() {
    var voices = speech.getVoices() || [];
    var order = [/^en.IE/i, /^en.GB/i, /^en/i];
    for (var i = 0; i < order.length; i++) {
      for (var j = 0; j < voices.length; j++) if (order[i].test(voices[j].lang)) return voices[j];
    }
    return null;
  }

  function stop() {
    if (!current) return;
    clearTimeout(current.timer);
    current = null;
    speech.cancel();
  }

  /** Reads the parts in order. onFail(reason) runs if the browser refuses or stays silent. `after` waits for anything being read. */
  function say(parts, onFail, after) {
    if (!able()) return onFail && onFail('unsupported');
    if (!after) stop();
    var before = after ? current : null;
    if (before) clearTimeout(before.timer);
    var job = current = { list: [], timer: 0, before: before };
    var voice = pickVoice();
    function fail(reason) {
      if (current !== job) return; // stopped, or something newer is being read
      stop();
      if (onFail) onFail(reason || 'unknown');
    }
    job.list = parts.map(function (text) {
      var u = new global.SpeechSynthesisUtterance(text);
      u.lang = voice ? voice.lang : 'en-GB';
      if (voice) u.voice = voice;
      u.onstart = function () { clearTimeout(job.timer); };
      u.onerror = function (e) { fail(e.error); };
      return u;
    });
    if (!before) job.timer = setTimeout(function () { fail('silent'); }, START_WAIT_MS);
    job.list.forEach(function (u) { speech.speak(u); });
  }

  var following = null; // the stage being followed, and which parts of it have been read

  /**
   * Reads a stage's question and answers when their time comes. Called often, with the time on the server's clock.
   * After a reload partway through, what has already gone by isn't read again.
   */
  function follow(view, now) {
    var stage = [view.code, view.gameNo, view.roundNo, view.stage].join(' ');
    if (!following || following.stage !== stage) {
      if (following) stop();
      following = { stage: stage };
    }
    if (view.paused) return stop();
    if (!view.speech) return;
    due('question', view.questionAt);
    due('answers', view.answersAt);

    function due(part, at) {
      if (!view.speech[part] || following[part] || now < at) return;
      following[part] = true;
      if (now - at < 3000) global.Voice.say(view.speech[part], null, true);
    }
  }

  /** iPhones speak only after something has been spoken during a tap. */
  function unlock() {
    if (able() && !current) speech.speak(new global.SpeechSynthesisUtterance(' '));
  }

  if (able()) speech.getVoices(); // the list often arrives a moment after it is first asked for

  global.Voice = { say: say, stop: stop, follow: follow, unlock: unlock };
})(window);
