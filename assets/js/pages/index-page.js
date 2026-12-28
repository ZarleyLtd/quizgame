/** Start page: enter a room code, or open the TV screen. Invite and reset links open here too. */
(function () {
  'use strict';
  var input = document.getElementById('room');
  document.getElementById('join').onsubmit = function (event) {
    event.preventDefault();
    var code = input.value.replace(/[^a-z]/gi, '').toUpperCase();
    if (code.length !== 4) return BriefMessage.show('The code has four letters', input, { durationMs: 1800 });
    location.href = 'play.html?room=' + code;
  };
  Account.openFromLink();
})();
