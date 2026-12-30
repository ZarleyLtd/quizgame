/**
 * Start page. Players and TVs see a room code box and a button for the TV. People connected with an account see how to
 * run a game and everything else they can do; admins see more. Invite and reset links open here too.
 */
(function () {
  'use strict';

  var el = Dom.el;

  Array.prototype.forEach.call(document.querySelectorAll('form.join'), function (form) {
    var input = form.querySelector('input');
    form.onsubmit = function (event) {
      event.preventDefault();
      var code = input.value.replace(/[^a-z]/gi, '').toUpperCase();
      if (code.length !== 4) return BriefMessage.show('The code has four letters', input, { durationMs: 1800 });
      location.href = 'play.html?room=' + code;
    };
  });

  function entry(label, about, open) {
    var control = typeof open === 'string' ? el('a', 'button quiet', label) : Dom.button(label, 'quiet', open);
    if (typeof open === 'string') control.href = open;
    return el('li', '', control, el('p', 'hint', about));
  }

  function fold(title, about, entries) {
    return el('details', 'fold', el('summary', '', title + ' ', el('small', '', about)), el('ul', 'sections', entries));
  }

  function draw() {
    var me = Account.get();
    document.getElementById('guest').hidden = !!me;
    document.getElementById('host').hidden = !me;
    if (!me) return;
    var admin = me.role === 'admin';
    var mine = entry('Your account', 'Change your password, or sign out.', function () { Account.menu(); });
    document.getElementById('welcome').textContent = 'Welcome, ' + me.nickname;
    document.getElementById('address').textContent = (location.host + location.pathname).replace(/[^\/]*$/, '') + 'tv';
    Dom.add(Dom.clear(document.getElementById('options')), admin ? [
      fold('Questions', 'Add, change, load and back up', [
        entry('Questions', 'See, add, change and delete questions, and check reported ones.', 'admin.html#questions'),
        entry('Load questions', 'Add many questions at once from a spreadsheet.', 'load.html'),
        entry('Families', 'Set up families who send in their own questions.', 'admin.html#families'),
        entry('Download a backup', 'Save a copy of every question on this device.', 'admin.html#backup'),
        entry('Restore a backup', 'Add back questions from a backup file.', 'admin.html#restore')
      ]),
      fold('Games', 'Who played, and the scores', [
        entry('Games', 'See current, completed and partial games.', 'admin.html#games')
      ]),
      fold('People', 'Invite hosts, and your own account', [
        entry('Accounts', 'Invite hosts and admins, and reset passwords.', 'admin.html#accounts'),
        mine
      ]),
      fold('Feedback', 'Bugs and ideas sent with the report button', [
        entry('Reports', 'See each report and what has been done about it. To send one, tap the round button at the bottom left of any page.', 'feedback.html')
      ])
    ] : [
      fold('Questions', 'Load your own', [entry('Load questions', 'Add your own questions from a spreadsheet.', 'load.html')]),
      fold('People', 'Invite a host, and your own account', [entry('Invite a host', 'Let someone else run games too.', Invites.open), mine]),
      me.reports ? fold('Feedback', 'Tell us about a bug or an idea', [
        entry('Your reports', 'See what you have sent, and the replies. To send one, tap the round button at the bottom left of any page.', 'feedback.html')
      ]) : null
    ]);
  }

  document.addEventListener('quizgame:account', draw);
  draw();
  Account.openFromLink();
})();
