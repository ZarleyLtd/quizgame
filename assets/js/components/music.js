/** Quiet background music for the TV while a timer runs. Old-style JavaScript. */
(function (global) {
  'use strict';

  var FILE = 'assets/audio/music.mp3';
  var VERSION = 1; // raise this when the file changes, because TVs hold on to old copies
  var VOLUME = 0.3;
  var tune = null;
  var asked = false;
  var playing = null; // { source, gain, began }
  var place = 0;      // where in the tune to carry on from, in seconds, so that each question doesn't sound the same

  function load() {
    var audio = Sounds.context;
    if (asked || !audio) return;
    asked = true;
    fetch(FILE + '?v=' + VERSION).then(function (r) {
      if (!r.ok) throw new Error(FILE);
      return r.arrayBuffer();
    }).then(function (data) {
      audio.decodeAudioData(data, function (decoded) { tune = decoded; }, function () {});
    }).catch(function () {}); // the game carries on without it
  }

  function start() {
    var audio = Sounds.context;
    var source = audio.createBufferSource();
    var gain = audio.createGain();
    source.buffer = tune;
    source.loop = true;
    source.connect(gain);
    gain.connect(audio.destination);
    gain.gain.setValueAtTime(0.0001, audio.currentTime);
    gain.gain.linearRampToValueAtTime(VOLUME, audio.currentTime + 0.8);
    source.start(0, place);
    playing = { source: source, gain: gain, began: audio.currentTime };
  }

  function stop() {
    var now = Sounds.context.currentTime;
    var level = VOLUME * Math.min(1, (now - playing.began) / 0.8);
    place = (place + now - playing.began) % tune.duration;
    playing.gain.gain.cancelScheduledValues(now);
    playing.gain.gain.setValueAtTime(level, now);
    playing.gain.gain.linearRampToValueAtTime(0, now + 0.2);
    playing.source.stop(now + 0.25);
    playing = null;
  }

  /** Says whether music should be playing now. Safe to call as often as you like. */
  function want(on) {
    if (playing && !on) stop();
    else if (on && !playing && tune && !Sounds.blocked()) start();
  }

  global.Music = { load: load, want: want };
})(window);
