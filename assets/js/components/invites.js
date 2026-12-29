/** Sending invites and reset codes, and the invites a host can make. */
(function (global) {
  'use strict';

  var el = Dom.el;
  var button = Dom.button;

  function when(date) { return new Date(date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); }

  function link(params) {
    var url = new URL('index.html', location.href);
    Object.keys(params).forEach(function (k) { url.searchParams.set(k, params[k]); });
    return url.href;
  }

  /** Shows a new code, the only time it can be seen, with a message that can be sent as it is. */
  function showCode(title, intro, r, url, message) {
    function copy(text, label) {
      return button(label, 'quiet', function (b) {
        navigator.clipboard.writeText(text).then(function () { b.textContent = 'Copied'; }, function () { b.textContent = 'Couldn\'t copy it'; });
      });
    }
    Account.show(title, [el('p', '', intro), el('p', 'code-box', r.code),
      navigator.share ? button('Share the message', '', function () { navigator.share({ text: message }).catch(function () {}); }) : copy(message, 'Copy the message'),
      copy(r.code, 'Copy the code'), copy(url, 'Copy the link'),
      el('p', 'hint', 'It works once, until ' + when(r.expiresAt) + '. It is shown only now: if it is lost, make a new one.'),
      button('Done', '', Account.close)]);
  }

  function showInvite(r, role, name) {
    var url = link({ invite: r.code });
    showCode('Invite' + (name ? ' for ' + name : ''), 'Send this to the person who will ' + (role === 'admin' ? 'be an admin.' : 'run games.'), r, url,
      'You\'re invited to ' + (role === 'admin' ? 'be an admin' : 'host games') + ' on QuizGame, the party quiz for a TV and phones.\n\n' +
      '1. Open this link: ' + url + '\n2. Choose a nickname and a password, then tap Register.\n\n' +
      'If the invite code isn\'t filled in for you, tap Connect, then "Register with an invite code", and enter: ' + r.code + '\n\n' +
      'The code works once, until ' + when(r.expiresAt) + '.');
  }

  function showReset(r, nickname) {
    var url = link({ reset: r.code, handle: nickname });
    showCode('Reset code for ' + nickname, 'Send this to ' + nickname + '.', r, url,
      'Here is how to choose a new password for your QuizGame account, ' + nickname + '.\n\n' +
      '1. Open this link: ' + url + '\n2. Choose a new password, then tap Reset.\n\n' +
      'If your nickname and the reset code aren\'t filled in for you, tap Connect, then "Forgot password?", and enter your nickname (' + nickname + '), this code and a new password: ' + r.code + '\n\n' +
      'The code works once, until ' + when(r.expiresAt) + '.');
  }

  /* ---------- For hosts ---------- */

  function api(op, body) {
    var full = { token: Account.token(), op: op };
    Object.keys(body || {}).forEach(function (k) { full[k] = body[k]; });
    return WorkingIndicator.withWorking(QuizApi.call('invites', full), 'One moment…');
  }

  function problem(anchor) {
    return function (e) {
      if (e.code === 'NOT_CONNECTED') { Account.close(); return Account.forget(); }
      BriefMessage.show(e.message, anchor && document.body.contains(anchor) ? anchor : null, { durationMs: 3000, multiline: true });
    };
  }

  function draw(r) {
    var name = el('input');
    name.id = 'invite-name';
    name.maxLength = 40;
    name.autocomplete = 'off';
    var label = el('label', '', 'Who is it for?');
    label.htmlFor = name.id;
    var make = el('button', '', 'Make an invite');
    var form = el('form', '', label, name, make);
    form.onsubmit = function (event) {
      event.preventDefault();
      var who = name.value.trim();
      if (!who) return BriefMessage.show('Type a name first', make, { durationMs: 1800 });
      api('add', { note: who }).then(function (next) { showInvite(next, 'host', who); }, problem(make));
    };
    Account.show('Invite a host', [el('p', 'hint', 'Hosts can run games, load questions and invite other hosts. Players don\'t need an invite.'), form,
      r.invites.length ? el('h2', '', 'Not used yet') : null,
      r.invites.map(function (i) {
        return el('div', 'row', el('span', '', i.note + ', until ' + when(i.expiresAt)),
          el('span', 'tools', button('Cancel it', 'quiet', function (b) { api('cancel', { id: i.id }).then(draw, problem(b)); })));
      }), button('Close', 'link', Account.close)]);
  }

  function open(anchor) { api('list').then(draw, problem(anchor)); }

  global.Invites = { open: open, when: when, showInvite: showInvite, showReset: showReset };
})(window);
