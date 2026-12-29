/** Turning a sound file into a short clip on the phone before it is sent. TVs play WAV, whatever their age. */
(function (global) {
  'use strict';

  var MAX_SECS = 10;
  var RATE = 22050;                  // a full clip is about 430 KB
  var MAX_FILE = 40 * 1024 * 1024;
  var Offline = global.OfflineAudioContext || global.webkitOfflineAudioContext;

  function fail(file) { return new Error('This browser can\'t open "' + file.name + '". Try an MP3, M4A or WAV'); }

  /** Resolves with the whole sound, unpacked. */
  function open(file) {
    if (file.size > MAX_FILE) return Promise.reject(new Error('"' + file.name + '" is too big. Use a shorter recording'));
    return file.arrayBuffer().then(function (data) {
      return new Promise(function (resolve, reject) {
        var made = new Offline(1, 1, RATE).decodeAudioData(data, resolve, reject);
        if (made && made.catch) made.catch(reject);
      });
    }).then(function (sound) {
      if (sound.duration < 0.2) throw fail(file);
      return sound;
    }, function () { throw fail(file); });
  }

  function loudest(samples) {
    var peak = 0;
    for (var i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
    return peak;
  }

  /** Where the sound begins, in seconds, leaving out any silence before it. */
  function begins(sound) {
    var samples = sound.getChannelData(0);
    var level = loudest(samples) * 0.05;
    var i = 0;
    while (i < samples.length && Math.abs(samples[i]) < level) i++;
    return i < samples.length ? Math.max(0, i / sound.sampleRate - 0.05) : 0;
  }

  function wav(samples) {
    var view = new DataView(new ArrayBuffer(44 + samples.length * 2));
    function word(at, text) { for (var i = 0; i < 4; i++) view.setUint8(at + i, text.charCodeAt(i)); }
    word(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    word(8, 'WAVE');
    word(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);        // plain samples
    view.setUint16(22, 1, true);        // one channel
    view.setUint32(24, RATE, true);
    view.setUint32(28, RATE * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    word(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    for (var i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true);
    return new Blob([view], { type: 'audio/wav' });
  }

  /** Up to 10 seconds from `start`, in one channel, at a steady loudness and with soft edges. */
  function cut(sound, start) {
    var secs = Math.min(MAX_SECS, sound.duration - start);
    var offline = new Offline(1, Math.max(1, Math.floor(secs * RATE)), RATE);
    var source = offline.createBufferSource();
    source.buffer = sound;
    source.connect(offline.destination);
    source.start(0, start);
    return new Promise(function (resolve, reject) {
      offline.oncomplete = function (e) { resolve(e.renderedBuffer); };
      var made = offline.startRendering();
      if (made && made.catch) made.catch(reject);
    }).then(function (part) {
      var samples = part.getChannelData(0);
      var peak = loudest(samples);
      if (peak < 0.001) throw new Error('That part is silent');
      var gain = Math.min(8, 0.9 / peak);
      var rise = RATE * 0.01;
      var fall = RATE * (start + secs < sound.duration - 0.05 ? 0.4 : 0.02);
      for (var i = 0; i < samples.length; i++) samples[i] *= gain * Math.min(1, i / rise, (samples.length - i) / fall);
      return wav(samples);
    });
  }

  /** The first 10 seconds, for when nobody is there to choose a part. */
  function make(file) {
    return open(file).then(function (sound) { return cut(sound, begins(sound)); });
  }

  global.SoundClip = {
    open: open, begins: begins, cut: cut, make: make, MAX_SECS: MAX_SECS,
    isSound: function (f) { return /^audio\//.test(f.type) || /\.(mp3|m4a|wav|ogg|oga|opus|aac|flac)$/i.test(f.name); }
  };
})(window);
