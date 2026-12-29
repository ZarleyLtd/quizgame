/**
 * Short spoken phrases for the TV, such as "Enter your fake answers now!". They are sound files in assets/audio
 * (see docs/phrases.md), so they work on a TV that has no voice of its own. Old-style JavaScript.
 */
(function (global) {
  'use strict';

  // How many recordings each group has. None yet, so the game uses sound effects only.
  var COUNTS = { first: 0, next: 0, last: 0, write: 0, vote: 0, choose: 0, hurry: 0, reveal: 0, answer: 0, scores: 0, end: 0 };
  var VERSION = 1; // raise this when a file changes, because TVs hold on to old copies
  var clips = null;
  var lastPlayed = {};
  var source = null;

  /** Fetches every phrase in advance, so that each one starts on time. */
  function load() {
    var audio = Sounds.context;
    if (clips || !audio) return;
    clips = {};
    Object.keys(COUNTS).forEach(function (group) {
      for (var n = 1; n <= COUNTS[group]; n++) fetchClip(audio, group + '-' + n);
    });
  }

  function fetchClip(audio, name) {
    fetch('assets/audio/' + name + '.wav?v=' + VERSION).then(function (r) {
      if (!r.ok) throw new Error(name);
      return r.arrayBuffer();
    }).then(function (data) {
      audio.decodeAudioData(data, function (clip) { clips[name] = clip; }, function () {});
    }).catch(function () {}); // the game carries on without it
  }

  function stop() {
    if (source) try { source.stop(); } catch (e) {}
    source = null;
  }

  /** Plays one of the group's phrases, not the same one twice running. */
  function play(group) {
    var ready = [];
    for (var n = 1; n <= COUNTS[group]; n++) if (clips && clips[group + '-' + n]) ready.push(group + '-' + n);
    if (ready.length > 1) ready = ready.filter(function (name) { return name !== lastPlayed[group]; });
    if (!ready.length || Sounds.blocked()) return;
    var name = ready[Math.floor(Math.random() * ready.length)];
    lastPlayed[group] = name;
    stop();
    source = Sounds.context.createBufferSource();
    source.buffer = clips[name];
    source.connect(Sounds.context.destination);
    source.start();
  }

  global.Phrases = { load: load, play: play, stop: stop };
})(window);
