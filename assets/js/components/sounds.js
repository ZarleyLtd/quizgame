/** The TV's sound effects, made in the browser so that there are no files to load. Old-style JavaScript. */
(function (global) {
  'use strict';

  var Ctx = global.AudioContext || global.webkitAudioContext;
  var audio = null;
  try { audio = Ctx ? new Ctx() : null; } catch (e) {}

  /** [frequency, start, length, volume, shape, frequency to slide to] in Hz and seconds */
  var SOUNDS = {
    join: [[660, 0, 0.12, 0.2], [880, 0.09, 0.2, 0.2]],
    question: [[392, 0, 0.3, 0.2], [523, 0.12, 0.3, 0.2], [659, 0.24, 0.5, 0.2]],
    vote: [[523, 0, 0.2, 0.2], [784, 0.14, 0.4, 0.2]],
    type: [[1900, 0, 0.025, 0.035, 'square']],
    warning: [[1319, 0, 0.5, 0.3, 'sine'], [3300, 0, 0.18, 0.08, 'sine'], [1319, 0.28, 0.9, 0.3, 'sine'], [3300, 0.28, 0.25, 0.08, 'sine']],
    tick: [[1000, 0, 0.06, 0.12]],
    lie: [[330, 0, 0.55, 0.12, 'sawtooth', 165]],
    author: [[700, 0, 0.1, 0.18], [930, 0.09, 0.2, 0.18]],
    truth: [[523, 0, 0.2, 0.2], [659, 0.13, 0.2, 0.2], [784, 0.26, 0.2, 0.2], [1047, 0.39, 0.8, 0.22]],
    scores: [[440, 0, 0.15, 0.18], [554, 0.12, 0.15, 0.18], [659, 0.24, 0.4, 0.18]],
    winner: [[523, 0, 0.18, 0.22], [523, 0.2, 0.18, 0.22], [523, 0.4, 0.18, 0.22], [698, 0.6, 0.5, 0.22],
      [659, 1.1, 0.25, 0.22], [698, 1.35, 0.25, 0.22], [784, 1.6, 0.25, 0.22], [1047, 1.85, 1.2, 0.24], [784, 1.85, 1.2, 0.14]]
  };

  function play(name) {
    if (!ready()) return;
    SOUNDS[name].forEach(function (n) {
      var at = audio.currentTime + 0.02 + n[1];
      var osc = audio.createOscillator();
      var gain = audio.createGain();
      osc.type = n[4] || 'triangle';
      osc.frequency.setValueAtTime(n[0], at);
      if (n[5]) osc.frequency.exponentialRampToValueAtTime(n[5], at + n[2]);
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(n[3], at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + n[2]);
      osc.connect(gain);
      gain.connect(audio.destination);
      osc.start(at);
      osc.stop(at + n[2] + 0.05);
    });
  }

  function ready() { return !!audio && audio.state === 'running'; }

  /** Browsers may keep a page silent until someone clicks it or presses a key. */
  function blocked() { return !!audio && audio.state !== 'running'; }
  function allow() { if (blocked()) audio.resume(); }
  document.addEventListener('click', allow);
  document.addEventListener('keydown', allow);

  global.Sounds = { play: play, blocked: blocked, context: audio };
})(window);
