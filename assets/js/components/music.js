/**
 * Quiet background music for the TV while a timer runs. Old-style JavaScript.
 * The tune is streamed, because a whole one unpacked in memory (45 MB) is a lot for an old TV.
 */
(function (global) {
  'use strict';

  // "Sneaky Quirky" by leberch, Pixabay Content License: https://pixabay.com/music/sneaky-sneaky-quirky-375841/
  var FILE = 'assets/audio/music.mp3';
  var VERSION = 1;   // raise this when the file changes, because TVs hold on to old copies
  var VOLUME = 0.6;  // suits this tune, which was recorded quietly
  var START = 0.4;   // the part to repeat, in seconds. It leaves out the silence at each end
  var END = 114.3;
  var tune = null;
  var gain = null;
  var began = 0;
  var playing = false;
  var pausing = null;

  function load() {
    var audio = Sounds.context;
    if (tune || !audio) return;
    tune = new Audio(FILE + '?v=' + VERSION);
    tune.preload = 'auto';
    tune.addEventListener('loadedmetadata', function () { if (tune.currentTime < START) tune.currentTime = START; });
    tune.addEventListener('timeupdate', function () { if (tune.currentTime >= END) tune.currentTime = START; });
    tune.addEventListener('ended', function () { if (playing) { tune.currentTime = START; run(); } });
    gain = audio.createGain();
    gain.gain.value = 0;
    audio.createMediaElementSource(tune).connect(gain);
    gain.connect(audio.destination);
  }

  /** If the tune can't play, the game carries on without it. */
  function run() {
    var started = tune.play();
    if (started && started.catch) started.catch(function () {});
  }

  /** Carries on from where it stopped, so that each question doesn't sound the same. */
  function start() {
    clearTimeout(pausing);
    playing = true;
    began = Sounds.context.currentTime;
    gain.gain.cancelScheduledValues(began);
    gain.gain.setValueAtTime(0, began);
    gain.gain.linearRampToValueAtTime(VOLUME, began + 0.8);
    run();
  }

  function stop() {
    var now = Sounds.context.currentTime;
    playing = false;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(VOLUME * Math.min(1, (now - began) / 0.8), now);
    gain.gain.linearRampToValueAtTime(0, now + 0.2);
    pausing = setTimeout(function () { tune.pause(); }, 300);
  }

  /** Says whether music should be playing now. Safe to call as often as you like. */
  function want(on) {
    if (playing && !on) stop();
    else if (on && !playing && tune && !Sounds.blocked()) start();
  }

  global.Music = { load: load, want: want };
})(window);
