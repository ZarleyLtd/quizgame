/** Phone side of the TV test: a remote control for tv-test.html. */
(function () {
  'use strict';

  var TIMEOUT_MS = 5000;
  var found = /[?&]code=([A-Z]{4})\b/.exec(location.search);
  var status = document.getElementById('status');
  var result = document.getElementById('result');
  var buttons = document.querySelectorAll('button');
  var pending = null;
  var link = null;

  function enable(on) {
    Array.prototype.forEach.call(buttons, function (b) { b.disabled = !on; });
  }

  function send(msg) {
    if (!link.send(msg)) result.textContent = 'Not connected. Wait a moment and try again.';
  }

  enable(false);
  if (!found) {
    status.textContent = 'No code. Scan the QR code on the TV.';
    return;
  }

  link = LiveChannel.open('quizgame-tv-test:' + found[1], function (msg) {
    if (msg.type !== 'pong' || !pending || msg.id !== pending.id) return;
    var ms = Date.now() - pending.at;
    clearTimeout(pending.timer);
    pending = null;
    result.textContent = 'The TV answered in ' + ms + ' ms.';
    send({ type: 'rtt', ms: ms });
  }, function (connected) {
    status.textContent = connected ? 'Connected. Code ' + found[1] : 'Connecting…';
    enable(connected);
  });
  if (!link) {
    status.textContent = 'This browser does not support live updates.';
    return;
  }

  document.getElementById('ping').onclick = function () {
    if (pending) clearTimeout(pending.timer);
    var id = String(Math.random());
    pending = {
      id: id,
      at: Date.now(),
      timer: setTimeout(function () {
        pending = null;
        result.textContent = 'No answer from the TV. Check what the TV shows beside Live updates.';
      }, TIMEOUT_MS)
    };
    result.textContent = 'Waiting for the TV…';
    send({ type: 'ping', id: id });
  };
  document.getElementById('sound').onclick = function () {
    result.textContent = 'Did you hear a chime from the TV?';
    send({ type: 'sound' });
  };
  document.getElementById('voice').onclick = function () {
    result.textContent = 'Did you hear the TV read a question? Was it clear?';
    send({ type: 'voice' });
  };
  document.getElementById('sample').onclick = function () {
    result.textContent = 'Can everyone in the room read it?';
    send({ type: 'view', view: 'sample' });
  };
  document.getElementById('checks').onclick = function () {
    result.textContent = '';
    send({ type: 'view', view: 'checks' });
  };
})();
