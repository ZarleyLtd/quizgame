/** Plays a question's own sound on the TV. Old-style JavaScript. */
(function (global) {
  'use strict';

  var url = '';
  var buffer = null;
  var source = null;
  var due = 0;      // when the clip should next start, by the server's clock, or 0
  var replayed = 0; // the host's last request to hear it again
  var LATE_MS = 6000;

  function load(link) {
    var request = new XMLHttpRequest();
    request.open('GET', link);
    request.responseType = 'arraybuffer';
    request.onload = function () {
      if (request.status !== 200) return again(link);
      var made = Sounds.context.decodeAudioData(request.response, function (b) { if (link === url) buffer = b; }, function () {});
      if (made && made.catch) made.catch(function () {}); // newer browsers report a failure twice
    };
    request.onerror = function () { again(link); };
    request.send();
  }

  function again(link) {
    setTimeout(function () { if (link === url) load(link); }, 1500);
  }

  function stop() {
    if (!source) return;
    source.onended = null;
    try { source.stop(); } catch (e) {}
    source = null;
  }

  function start() {
    stop();
    source = Sounds.context.createBufferSource();
    source.buffer = buffer;
    source.connect(Sounds.context.destination);
    source.onended = function () { source = null; };
    source.start(0);
  }

  /** Call often, with the latest view. A clip that is only a little late still plays, but not one from before a reload. */
  function follow(view, now) {
    var link = Sounds.context && view.stage !== 'scores' && view.question && view.question.sound || '';
    if (link !== url) {
      stop();
      url = link;
      buffer = null;
      replayed = view.replayAt || 0;
      due = link && view.soundAt || 0;
      if (link) load(link);
    }
    if (!url) return;
    if (view.replayAt && view.replayAt !== replayed) {
      replayed = view.replayAt;
      due = now;
    }
    if (due && now > due + LATE_MS) due = 0;
    if (due && now >= due && buffer && !Sounds.blocked()) {
      due = 0;
      start();
    }
  }

  global.Clip = { follow: follow, playing: function () { return !!source; } };
})(window);
