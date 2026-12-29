/**
 * Shrinking pictures on the phone before they are sent, and the box for adding a picture or sound to a question.
 * A question has one or the other, and either way the stored name is its `picture`.
 */
(function (global) {
  'use strict';

  var el = Dom.el;
  var button = Dom.button;
  var TARGET = 100 * 1024; // bytes
  var LONGEST = 1280;      // pixels
  var QUALITIES = [0.82, 0.74, 0.66, 0.58, 0.5];

  function open(file) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      var url = URL.createObjectURL(file);
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('This browser can\'t open "' + file.name + '". Try a JPEG or PNG')); };
      img.src = url;
    });
  }

  function encode(img, longest, quality) {
    var scale = Math.min(1, longest / Math.max(img.naturalWidth, img.naturalHeight));
    var canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // behind see-through pictures
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) { if (blob) resolve(blob); else reject(new Error('That picture couldn\'t be shrunk')); }, 'image/jpeg', quality);
    });
  }

  /** A JPEG of about 100 KB or less. Drawing it afresh also drops hidden details such as where a photo was taken. */
  function shrink(file) {
    return open(file).then(function (img) {
      function attempt(longest, step) {
        return encode(img, longest, QUALITIES[step]).then(function (blob) {
          if (blob.size <= TARGET || longest < 500) return blob;
          return step + 1 < QUALITIES.length ? attempt(longest, step + 1) : attempt(Math.round(longest * 0.8), 1);
        });
      }
      return attempt(LONGEST, 0);
    });
  }

  function base64(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(reader.result.split(',')[1]); };
      reader.onerror = function () { reject(new Error('That file couldn\'t be read')); };
      reader.readAsDataURL(blob);
    });
  }

  /** Shrinks and sends a picture or sound. `who` is { token } or { setterToken }. Resolves with the name to save. */
  function send(file, who) {
    return (SoundClip.isSound(file) ? SoundClip.make(file) : shrink(file)).then(function (blob) { return store(blob, who); });
  }

  function store(blob, who) {
    return base64(blob).then(function (data) {
      var body = { data: data };
      Object.keys(who).forEach(function (k) { body[k] = who[k]; });
      return QuizApi.call('picture', body);
    }).then(function (r) { return r.picture; });
  }

  function isSoundName(name) { return /\.wav$/.test(name || ''); }

  function player(src) {
    var node = el('audio');
    node.controls = true;
    node.src = src;
    return node;
  }

  /** The box on a question form. `value()` gives the name to save, or null. `busy()` says why it can't be saved yet, or ''. */
  function picker(q, who, problem) {
    var name = q.picture || null;
    var busy = '';
    var shown = q.pictureUrl;
    var box = el('div', 'picture-box');
    var pictures = chooser('image/*', function (f) { add(shrink(f)); });
    var sounds = chooser('audio/*,.mp3,.m4a,.wav,.ogg,.aac,.flac', choosePart);

    function chooser(accept, use) {
      var file = el('input');
      file.type = 'file';
      file.accept = accept;
      file.hidden = true;
      file.onchange = function () {
        var chosen = file.files[0];
        file.value = '';
        if (chosen) use(chosen);
      };
      return file;
    }

    function trouble(e) {
      busy = '';
      draw();
      problem(box)(e);
    }

    /** Sends a picture or sound that is ready, or a promise of one. */
    function add(making) {
      busy = 'The file is still being added';
      WorkingIndicator.withWorking(Promise.resolve(making).then(function (blob) {
        return store(blob, who).then(function (stored) {
          name = stored;
          shown = URL.createObjectURL(blob);
        });
      }), 'Adding it…').then(function () {
        busy = '';
        draw();
      }, trouble);
    }

    function draw() {
      Dom.clear(box);
      var sound = isSoundName(name);
      var node = null;
      if (name && shown) {
        node = sound ? player(shown) : el('img');
        node.src = shown;
        if (!sound) node.alt = 'The picture for this question';
      }
      Dom.add(box, [node, name && !shown ? el('p', 'hint', 'This question has a ' + (sound ? 'sound.' : 'picture.')) : null, el('div', 'tools',
        button(name ? 'Use a different picture' : 'Add a picture (optional)', 'quiet', function () { pictures.click(); }),
        button(name ? 'Use a different sound' : 'Add a sound (optional)', 'quiet', function () { sounds.click(); }),
        name ? button('Remove it', 'quiet', function () { name = shown = null; draw(); }) : null), pictures, sounds]);
    }

    /** Lets the person hear the clip, and choose which part to use if the sound is long. */
    function choosePart(file) {
      busy = 'Choose Use this sound first, or Cancel';
      WorkingIndicator.withWorking(SoundClip.open(file).then(function (sound) {
        var from = SoundClip.begins(sound);
        return SoundClip.cut(sound, from).then(function (clip) { part(sound, from, clip); });
      }), 'Opening the sound…').catch(trouble);
    }

    function part(sound, from, clip) {
      var listen = player(URL.createObjectURL(clip));
      var last = sound.duration - SoundClip.MAX_SECS;
      var slider = null;
      var label = null;
      var latest = 0;
      function say() { label.textContent = 'Start at ' + Math.floor(slider.value / 60) + ':' + ('0' + Math.floor(slider.value % 60)).slice(-2); }
      if (last > 0.5) {
        slider = el('input');
        slider.type = 'range';
        slider.id = 'clip-start';
        slider.max = last;
        slider.step = 0.1;
        slider.value = from;
        label = el('label');
        label.htmlFor = slider.id;
        slider.oninput = say;
        slider.onchange = function () {
          var mine = ++latest;
          use.disabled = true;
          SoundClip.cut(sound, Number(slider.value)).then(function (next) {
            if (mine !== latest) return;
            clip = next;
            listen.src = URL.createObjectURL(clip);
            use.disabled = false;
          }, function (e) { if (mine === latest) BriefMessage.show(e.message, slider, { durationMs: 2500 }); });
        };
        say();
      }
      var use = button('Use this sound', '', function () { add(clip); });
      Dom.clear(box);
      Dom.add(box, [slider ? el('p', 'hint', 'Up to 10 seconds can be used. Move the slider to choose which part, and press play to hear it.') : null,
        label, slider, listen, el('div', 'tools', use, button('Cancel', 'quiet', function () { busy = ''; draw(); }))]);
    }

    draw();
    return { node: box, value: function () { return name; }, busy: function () { return busy; } };
  }

  global.Picture = {
    send: send, picker: picker, player: player, isSoundName: isSoundName,
    isFile: function (f) { return /^image\//.test(f.type) || /\.(heic|heif)$/i.test(f.name) || SoundClip.isSound(f); }
  };
})(window);
