/**
 * Host and admin accounts on this phone: connect, register, reset and change password.
 * Players never need one. Fires "quizgame:account" on document whenever the account changes.
 */
(function (global) {
  'use strict';

  var el = Dom.el;
  var button = Dom.button;
  var me = Dom.store('account'); // { token, nickname, role }
  var box = null;                // the open dialog
  var finish = null;

  function set(account) {
    var before = JSON.stringify(me);
    me = account;
    Dom.store('account', account);
    if (JSON.stringify(me) === before) return;
    drawChip();
    document.dispatchEvent(new CustomEvent('quizgame:account'));
  }

  function call(op, body) {
    var full = { op: op, token: me && me.token };
    Object.keys(body || {}).forEach(function (k) { full[k] = body[k]; });
    return QuizApi.call('account', full);
  }

  function roleName(role) { return role === 'admin' ? 'admin' : 'host'; }

  /* ---------- Dialog ---------- */

  /** Shows these parts in the dialog, opening it if need be. */
  function show(title, parts) {
    if (!box) {
      box = el('dialog', 'sheet');
      box.onclose = function () {
        box.remove();
        box = null;
        var done = finish;
        finish = null;
        if (done) done(me);
      };
      document.body.appendChild(box);
      box.showModal();
    }
    Dom.clear(box);
    Dom.add(box, [el('h2', '', title), parts]);
    box.setAttribute('aria-label', title);
    var empty = Array.prototype.filter.call(box.querySelectorAll('input:not([readonly])'), function (i) { return !i.value; })[0];
    if (empty) empty.focus();
  }

  function close() { if (box) box.close(); }

  /** Runs `open` and resolves with the account, or null, once the dialog is closed. */
  function whenClosed(open) {
    return new Promise(function (resolve) {
      finish = resolve;
      open();
    });
  }

  /** fields: [name, label, type, autocomplete, value]. `send` gets the values and returns a promise. */
  function form(title, intro, fields, label, send, links) {
    var inputs = {};
    var error = el('p', 'flag');
    error.setAttribute('role', 'alert');
    var go = el('button', '', label);
    var f = el('form', '', fields.map(function (x) {
      var input = inputs[x[0]] = el('input');
      input.type = x[2];
      input.id = 'account-' + x[0];
      input.autocomplete = x[3];
      input.setAttribute('autocapitalize', 'none');
      input.spellcheck = false;
      input.value = x[4] || '';
      var l = el('label', '', x[1]);
      l.htmlFor = input.id;
      return [l, input];
    }), error, go);
    f.onsubmit = function (event) {
      event.preventDefault();
      var values = {};
      Object.keys(inputs).forEach(function (k) { values[k] = inputs[k].value; });
      if (Object.keys(values).some(function (k) { return !values[k]; })) return fail('Fill in every box');
      if ('again' in values && values.again !== values.password) return fail('The two passwords are different');
      error.textContent = '';
      go.disabled = true;
      go.textContent = 'One moment…';
      send(values).catch(function (e) { fail(e.message); });
    };
    function fail(message) {
      error.textContent = message;
      go.disabled = false;
      go.textContent = label;
    }
    show(title, [intro, f, links, button('Cancel', 'link', close)]);
    return error;
  }

  function hint(text) { return text ? el('p', 'hint', text) : null; }

  /* ---------- Forms ---------- */

  function connectForm(note) {
    form('Connect', hint(note || 'For people who run games. Players don\'t need an account.'),
      [['nickname', 'Nickname', 'text', 'username'], ['password', 'Password', 'password', 'current-password']], 'Connect',
      function (v) { return call('connect', v).then(function (a) { set(a); close(); }); },
      [button('Register with an invite code', 'link', function () { registerForm(''); }),
        button('Forgot password?', 'link', function () { resetForm('', ''); })]);
  }

  function otherAccount(what) {
    return me ? hint('You are connected as ' + me.nickname + ' on this device. ' + what) : null;
  }

  function registerForm(code) {
    var invited = el('p', '');
    form('Register', [invited, otherAccount('Registering makes a new account and connects you to that instead.')],
      [['code', 'Invite code', 'text', 'off', code], ['nickname', 'Choose a nickname', 'text', 'username'],
        ['password', 'Choose a password (at least 8 characters)', 'password', 'new-password'], ['again', 'Password again', 'password', 'new-password']], 'Register',
      function (v) { return call('register', v).then(function (a) { set(a); welcome(); }); });
    if (!code) return;
    call('preview', { code: code }).then(function (r) {
      invited.textContent = r.role === 'admin' ? 'You\'re invited to be a QuizGame admin.' : 'You\'re invited to host games on QuizGame.';
    }, function (e) {
      invited.className = 'flag';
      invited.textContent = e.message;
    });
  }

  function welcome() {
    show('Welcome, ' + me.nickname, [
      el('p', '', 'To run a game, open this site on the TV or a laptop and choose "Show the game on this screen". Then scan the code with this phone.'),
      el('p', 'hint', 'To keep QuizGame on your home screen, open your browser\'s menu and choose Install or Add to Home Screen.'),
      pageLink('Load questions', 'load.html'), me.role === 'admin' ? pageLink('Admin page', 'admin.html') : null, button('Done', '', close)]);
  }

  function resetForm(nickname, code) {
    form('Reset password', [hint(code ? '' : 'Ask an admin for a reset code first.'), otherAccount('Resetting connects you as ' + (nickname || 'the other account') + ' instead.')],
      [['nickname', 'Nickname', 'text', 'username', nickname], ['code', 'Reset code', 'text', 'off', code],
        ['password', 'New password (at least 8 characters)', 'password', 'new-password']], 'Reset',
      function (v) { return call('reset', v).then(function (a) { set(a); close(); }); });
  }

  function passwordForm() {
    form('Change password', hint('This signs you out on your other devices.'),
      [['current', 'Current password', 'password', 'current-password'], ['password', 'New password (at least 8 characters)', 'password', 'new-password'],
        ['again', 'New password again', 'password', 'new-password']], 'Change password',
      function (v) {
        return call('password', { current: v.current, password: v.password }).then(function () {
          show('Password changed', button('Done', '', close));
        });
      });
  }

  /** A link to a page for account holders, or nothing on that page itself. */
  function pageLink(label, page) {
    if (location.pathname.split('/').pop() === page) return null;
    var a = el('a', 'button quiet', label);
    a.href = page;
    return a;
  }

  function signOut() {
    call('signout').catch(function () {}); // this device forgets the account either way
    set(null);
  }

  /** `note` says what signing out would do on this page. */
  function menu(note) {
    show(me.nickname, [hint('You are connected with ' + (me.role === 'admin' ? 'an admin' : 'a host') + ' account.'),
      pageLink('Load questions', 'load.html'), me.role === 'admin' ? pageLink('Admin page', 'admin.html') : null,
      /\/(index\.html)?$/.test(location.pathname) ? null : pageLink('Start page', 'index.html'),
      button('Change password', 'quiet', passwordForm),
      button('Use another account', 'quiet', function () { signOut(); connectForm(); }),
      button('Sign out', 'quiet', function () { signOut(); close(); }), hint(note), button('Close', 'link', close)]);
  }

  /* ---------- Page heading ---------- */

  /** Pages with class "with-account" on their heading show a Connect button, or the nickname. */
  function drawChip() {
    var head = document.querySelector('.brand.with-account');
    if (!head) return;
    var old = head.querySelector('.account');
    if (old) head.removeChild(old);
    head.appendChild(button(me ? me.nickname : 'Connect', 'quiet account', function () { if (me) menu(); else connectForm(); }));
  }

  /** Opens the right form if the page was opened from an invite or reset link, and takes the code out of the address. */
  function openFromLink() {
    var invite = Dom.param('invite');
    var reset = Dom.param('reset');
    var nickname = Dom.param('handle');
    if (!invite && !reset) return;
    history.replaceState(null, '', location.pathname);
    if (invite) registerForm(invite);
    else resetForm(nickname, reset);
  }

  // Ends here if the account was switched off, reset or signed out elsewhere. No connection is not a reason to forget it.
  if (me) {
    call('whoami').then(function (a) {
      if (me) set({ token: me.token, nickname: a.nickname, role: a.role });
    }, function (e) { if (e.code === 'NOT_CONNECTED') set(null); });
  }
  drawChip();

  /** Only for hosts and admins, who may install the app. Players' phones and TVs don't need it. */
  function installable() {
    if (me && 'serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(function () {});
  }
  document.addEventListener('quizgame:account', installable);
  installable();

  global.Account = {
    get: function () { return me; },
    token: function () { return me ? me.token : null; },
    forget: function () { set(null); },
    connect: function (note) { return whenClosed(function () { connectForm(note); }); },
    menu: menu,
    openFromLink: openFromLink,
    roleName: roleName,
    show: show,
    close: close
  };
})(window);
