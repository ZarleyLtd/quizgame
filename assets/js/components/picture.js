/** Shrinking pictures on the phone before they are sent, and the box for adding one to a question. */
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
      reader.onerror = function () { reject(new Error('That picture couldn\'t be read')); };
      reader.readAsDataURL(blob);
    });
  }

  /** Shrinks and sends a picture. `who` is { token } or { setterToken }. Resolves with the name to save. */
  function send(file, who) {
    return shrink(file).then(base64).then(function (data) {
      var body = { data: data };
      Object.keys(who).forEach(function (k) { body[k] = who[k]; });
      return QuizApi.call('picture', body);
    }).then(function (r) { return r.picture; });
  }

  /** The box on a question form. `value()` gives the name to save, or null. `busy()` says one is still being sent. */
  function picker(q, who, problem) {
    var name = q.picture || null;
    var busy = false;
    var box = el('div', 'picture-box');
    var file = el('input');
    file.type = 'file';
    file.accept = 'image/*';
    file.hidden = true;

    function draw(src) {
      Dom.clear(box);
      var img = null;
      if (name && src) {
        img = el('img');
        img.src = src;
        img.alt = 'The picture for this question';
      }
      Dom.add(box, [img, name && !src ? el('p', 'hint', 'This question has a picture.') : null, el('div', 'tools',
        button(name ? 'Change the picture' : 'Add a picture (optional)', 'quiet', function () { file.click(); }),
        name ? button('Remove it', 'quiet', function () { name = null; draw(); }) : null), file]);
    }

    file.onchange = function () {
      var chosen = file.files[0];
      file.value = '';
      if (!chosen) return;
      busy = true;
      WorkingIndicator.withWorking(send(chosen, who), 'Adding the picture…').then(function (stored) {
        busy = false;
        name = stored;
        draw(URL.createObjectURL(chosen));
      }, function (e) {
        busy = false;
        problem(box)(e);
      });
    };
    draw(q.pictureUrl);
    return { node: box, value: function () { return name; }, busy: function () { return busy; } };
  }

  global.Picture = { send: send, picker: picker, isPicture: function (f) { return /^image\//.test(f.type) || /\.(heic|heif)$/i.test(f.name); } };
})(window);
