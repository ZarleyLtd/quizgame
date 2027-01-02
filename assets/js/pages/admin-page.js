/** The admin sections. The main page links to each one, as in admin.html#accounts. Answers stay hidden until tapped, so the owner can still play. */
(function () {
  'use strict';

  var el = Dom.el;
  var button = Dom.button;
  var number = Dom.number;
  var root = document.getElementById('app');
  var questions = [];
  var filter = 'all';
  var open = {};
  var place = null; // where the question being edited was in the list

  function api(op, body) {
    var full = { token: Account.token(), op: op };
    Object.keys(body || {}).forEach(function (k) { full[k] = body[k]; });
    return WorkingIndicator.withWorking(QuizApi.call('admin', full), 'One moment…');
  }

  function problem(anchor) {
    return function (e) {
      if (e.code === 'NOT_CONNECTED') return Account.forget(); // the page then asks for an account
      if (e.code === 'NOT_ADMIN') return needAccount();
      BriefMessage.show(e.message, anchor, { durationMs: 2500, multiline: true });
    };
  }

  function needAccount() {
    var me = Account.get();
    Dom.clear(root);
    Dom.add(root, [el('h1', '', 'Admin'),
      el('p', '', me ? 'You are connected as ' + me.nickname + '. This page needs an admin account.' : 'Connect with an admin account to use this page.'),
      me ? button('Change account', '', function () { Account.menu(); }) : button('Connect', '', function () { Account.connect('This page needs an admin account.'); })]);
  }

  /** The main page, shared with hosts, lists the sections. */
  function home() { location.href = 'index.html'; }

  /** Opens a section, with a way back to the main page at the top. */
  function page(title, parts) {
    Dom.clear(root);
    root.style.minHeight = '';
    Dom.add(root, [button('← Back to main page', 'link back', home), el('h1', '', title), parts]);
  }

  /* ---------- Questions ---------- */

  function load(anchor) {
    return api('list').then(function (r) {
      questions = r.questions;
      redraw();
    }, problem(anchor && anchor.nodeType ? anchor : null));
  }

  /** Family questions appear only when chosen, so that nobody reads them by accident before a game. */
  function matches(q) {
    if (filter === 'flagged') return q.flags.length;
    if (filter.indexOf('family:') === 0) return q.family_id === filter.slice(7);
    if (q.family_id) return false;
    if (filter === 'off') return !q.active;
    return filter === 'all' || q.category === filter;
  }

  /** Draws the list again without losing the place in it. */
  function redraw() {
    var top = window.scrollY;
    draw();
    if (place) {
      top = place.scroll;
      var row = root.querySelector('li[data-id="' + place.id + '"]');
      if (row) top = row.getBoundingClientRect().top + window.scrollY - place.top; // where it was on the screen
      place = null;
    }
    window.scrollTo(0, top);
  }

  function draw() {
    var library = questions.filter(function (q) { return !q.family_id; });
    var cats = library.map(function (q) { return q.category; }).filter(function (c, i, all) { return all.indexOf(c) === i; });
    var flagged = questions.filter(function (q) { return q.flags.length; }).length;
    var families = {};
    questions.forEach(function (q) { if (q.family_id) families['family:' + q.family_id] = 'Family: ' + q.family; });
    var select = el('select', '', [['all', 'Library: all ' + library.length], ['flagged', 'Reported (' + flagged + ')'], ['off', 'Switched off']]
      .concat(cats.map(function (c) { return [c, c]; }), Object.keys(families).map(function (k) { return [k, families[k]]; })).map(function (o) {
        var node = el('option', '', o[1]);
        node.value = o[0];
        node.selected = o[0] === filter;
        return node;
      }));
    select.setAttribute('aria-label', 'Show');
    select.onchange = function () { filter = select.value; draw(); window.scrollTo(0, 0); };
    page('Questions', [el('p', 'hint', 'Answers stay hidden until you tap Show, so that you can still play.'), select,
      el('div', 'tools', button('Add a question', 'quiet', function () { edit({ accepted: [], samples: [], category: 'General' }); })),
      el('ul', 'questions', questions.filter(matches).map(item))]);
  }

  function item(q) {
    var shown = open[q.id];
    var row = el('li', q.active ? '' : 'off',
      el('p', 'hint', (q.family ? 'Sent in by ' + (q.setter || 'someone') : q.category + (q.loaded_by ? ' · loaded by ' + q.loaded_by : '')) + ' · used ' + Dom.plural(q.times_used, 'time') + (!q.picture ? '' : Picture.isSoundName(q.picture) ? ' · has a sound' : ' · has a picture') + (q.active ? '' : ' · switched off')),
      el('p', '', q.text),
      q.flags.length ? el('p', 'flag', 'Reported: ' + q.flags.join(', ')) : null,
      shown ? el('div', 'secret', q.pictureUrl ? shownPicture(q) : null, el('p', '', 'Answer: ', el('strong', '', q.answer)), el('p', '', 'Samples: ' + q.samples.join(', ')),
        q.fact ? el('p', '', q.fact) : null, q.source_url ? source(q.source_url) : null) : null,
      el('div', 'tools',
        button(shown ? 'Hide' : 'Show', 'quiet toggle', function () { toggle(q, row); }),
        shown ? button('Edit', 'quiet', function () { edit(q); }) : null,
        q.flags.length ? button('It\'s fine', 'quiet', function (b) { api('resolve', { id: q.id }).then(load, problem(b)); }) : null,
        button(q.active ? 'Switch off' : 'Switch on', 'quiet', function (b) { api('active', { id: q.id, active: !q.active }).then(load, problem(b)); }),
        button('Delete', 'quiet', function (b) { remove(q, b); })));
    row.dataset.id = q.id;
    return row;
  }

  /** Shows or hides one answer, leaving the rest of the page alone. */
  function toggle(q, row) {
    root.style.minHeight = root.offsetHeight + 'px'; // hiding the last one mustn't shorten the page and move everything
    open[q.id] = !open[q.id];
    var next = item(q);
    root.querySelector('.questions').replaceChild(next, row);
    next.querySelector('.toggle').focus({ preventScroll: true });
  }

  function shownPicture(q) {
    if (Picture.isSoundName(q.picture)) return Picture.player(q.pictureUrl);
    var img = el('img', 'picture');
    img.src = q.pictureUrl;
    img.alt = 'The picture for this question';
    return img;
  }

  function remove(q, anchor) {
    ConfirmDialog.show({
      message: 'Delete this question for good? "' + q.text + '" To stop using it but keep it, choose Switch off instead.', confirmLabel: 'Delete', danger: true
    }).then(function (yes) { if (yes) api('delete', { id: q.id }).then(load, problem(anchor)); });
  }

  function source(url) {
    if (!/^https:\/\//.test(url)) return null;
    var a = el('a', '', 'Source');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    return el('p', '', a);
  }

  function edit(q) {
    var fields = {};
    function field(key, label, value, rows) {
      var input = el(rows ? 'textarea' : 'input');
      if (rows) input.rows = rows;
      input.value = value || '';
      input.id = 'f-' + key;
      fields[key] = input;
      var l = el('label', '', label);
      l.htmlFor = input.id;
      return [l, input];
    }
    function lines(key) {
      return fields[key].value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    }
    var save = el('button', '', 'Save');
    var picture = Picture.picker(q, { token: Account.token() }, problem);
    var form = el('form', '', field('text', 'Question', q.text, 3), picture.node, field('answer', 'Real answer', q.answer),
      field('accepted', 'Other ways to say it, one per line', q.accepted.join('\n'), 3),
      field('samples', 'Sample wrong answers, one per line (3 to 5)', q.samples.join('\n'), 5),
      field('category', 'Category', q.category), field('fact', 'Fact to show at the reveal (optional)', q.fact, 2),
      field('source_url', 'Source link (optional)', q.source_url), save, button('Cancel', 'quiet', redraw));
    form.onsubmit = function (event) {
      event.preventDefault();
      var next = {
        id: q.id, picture: picture.value(), text: fields.text.value.trim(), answer: fields.answer.value.trim(), accepted: lines('accepted'), samples: lines('samples'),
        category: fields.category.value.trim() || 'General', fact: fields.fact.value.trim() || null, source_url: fields.source_url.value.trim() || null
      };
      if (picture.busy()) return BriefMessage.show(picture.busy(), save, { durationMs: 1800 });
      if (!next.text || !next.answer || next.samples.length < 3) {
        return BriefMessage.show('It needs a question, an answer and at least 3 wrong answers', save, { durationMs: 2500, multiline: true });
      }
      api('save', { question: next }).then(load, problem(save));
    };
    var row = root.querySelector('li[data-id="' + q.id + '"]');
    place = { id: q.id, scroll: window.scrollY, top: row ? row.getBoundingClientRect().top : 0 };
    Dom.clear(root);
    root.style.minHeight = '';
    root.appendChild(el('h1', '', q.id ? 'Edit question' : 'New question'));
    root.appendChild(form);
    window.scrollTo(0, 0);
  }

  /* ---------- Families ---------- */

  function showFamilies(anchor) { api('families').then(drawFamilies, problem(anchor)); }

  function linkFor(f) { return location.href.replace(/[^\/]*([?#].*)?$/, '') + 'submit.html?family=' + f.key; }

  function share(f, anchor) {
    var message = { title: 'QuizGame', text: 'Send in your questions for the ' + f.name + ' quiz:', url: linkFor(f) };
    if (navigator.share) return navigator.share(message).catch(function () {}); // closing the share sheet is not an error
    navigator.clipboard.writeText(message.text + ' ' + message.url).then(function () {
      BriefMessage.show('Link copied', anchor, { durationMs: 1500 });
    }, function () { BriefMessage.show('Couldn\'t copy it. Select the link above', anchor, { durationMs: 2500, multiline: true }); });
  }

  function drawFamilies(r) {
    var input = el('input');
    input.id = 'family-name';
    input.maxLength = 30;
    input.autocomplete = 'off';
    var label = el('label', '', 'New family or group, for example Murphy');
    label.htmlFor = 'family-name';
    var add = el('button', 'quiet', 'Add it');
    var form = el('form', '', label, input, add);
    form.onsubmit = function (event) {
      event.preventDefault();
      var name = input.value.replace(/\s+/g, ' ').trim();
      if (!name) return BriefMessage.show('Type a name first', add, { durationMs: 1800 });
      api('family_add', { name: name }).then(drawFamilies, problem(add));
    };
    page('Families', [el('p', 'hint', 'Send people the link so that they can send in questions. The host types the code in the lobby to use them.'),
      el('ul', 'questions', r.families.map(family)), form]);
    window.scrollTo(0, 0);
  }

  function family(f) {
    return el('li', '', el('h2', '', f.name), el('p', '', 'Family code: ', el('strong', 'family-code', f.code)),
      el('p', 'hint address', linkFor(f)),
      el('div', 'tools', button('Share the link', 'quiet', function (b) { share(f, b); }),
        button('Replace the link', 'quiet', function (b) {
          ConfirmDialog.show({ message: 'Make a new link? The old one will stop working for anyone who hasn\'t used it yet.', confirmLabel: 'Replace it', danger: true })
            .then(function (yes) { if (yes) api('family_link', { id: f.id }).then(drawFamilies, problem(b)); });
        })),
      f.setters.length ? f.setters.map(function (s) {
        return el('div', 'row', el('span', '', s.name + ': ' + Dom.plural(s.count, 'question')),
          s.waiting ? el('span', 'hint', 'Can sign in again') : el('span', 'tools', button('Let back in', 'quiet', function (b) {
            ConfirmDialog.show({ message: 'Use this if ' + s.name + ' has lost access. The next person to open the link and type that name will see their questions.', confirmLabel: 'Let them in' })
              .then(function (yes) { if (yes) api('setter_reset', { id: s.id }).then(drawFamilies, problem(b)); });
          })));
      }) : el('p', 'hint', 'Nobody has sent anything in yet.'));
  }

  /* ---------- Accounts ---------- */

  function showAccounts(anchor) { api('accounts').then(drawAccounts, problem(anchor)); }

  function drawAccounts(r) {
    var role = el('select', '', [['host', 'Host: can run games'], ['admin', 'Admin: can do everything']].map(function (o) {
      var node = el('option', '', o[1]);
      node.value = o[0];
      return node;
    }));
    role.id = 'invite-role';
    var roleLabel = el('label', '', 'Kind of account');
    roleLabel.htmlFor = role.id;
    var note = el('input');
    note.id = 'invite-note';
    note.maxLength = 40;
    note.autocomplete = 'off';
    var noteLabel = el('label', '', 'Who is it for? Only admins see this');
    noteLabel.htmlFor = note.id;
    var make = el('button', 'quiet', 'Make an invite');
    var form = el('form', '', roleLabel, role, noteLabel, note, make);
    form.onsubmit = function (event) {
      event.preventDefault();
      var name = note.value.trim();
      api('invite_add', { role: role.value, note: name }).then(function (next) {
        drawAccounts(next);
        Invites.showInvite(next, role.value, name);
      }, problem(make));
    };
    page('Accounts', [el('p', 'hint', 'Hosts can run games. Admins can do everything, including this page. Players need no account.'),
      el('p', 'hint', 'Allow reports gives a host the round button for sending bugs and ideas. It appears the next time they open a page.'),
      el('p', 'hint', 'Started counts every game they were in, including as host or quizmaster. Completed counts those they stayed in to the end.'),
      el('ul', 'questions', r.accounts.map(account)),
      r.invites.length ? el('h2', '', 'Invites not used yet') : null,
      r.invites.map(function (i) {
        return el('div', 'row', el('span', '', (i.note || 'No name') + ' (' + Account.roleName(i.role) + '), until ' + Invites.when(i.expiresAt)),
          el('span', 'tools', button('Cancel it', 'quiet', function (b) { api('invite_cancel', { id: i.id }).then(drawAccounts, problem(b)); })));
      }),
      el('h2', '', 'Invite someone'), form]);
    window.scrollTo(0, 0);
  }

  function account(a) {
    var other = a.role === 'admin' ? 'host' : 'admin';
    function sure(message, label, op, body) {
      return function (b) {
        ConfirmDialog.show({ message: message, confirmLabel: label }).then(function (yes) {
          if (yes) api(op, body).then(function (r) { drawAccounts(r); if (r.code) Invites.showReset(r, a.nickname); }, problem(b));
        });
      };
    }
    return el('li', a.active ? '' : 'off', el('h2', '', a.nickname),
      el('p', 'hint', [a.role === 'admin' ? 'Admin' : 'Host', a.role !== 'admin' && a.reports ? 'can send reports' : '', a.me ? 'you' : a.note, 'last used ' + Invites.when(a.lastSeen), a.active ? '' : 'switched off'].filter(Boolean).join(' · ')),
      el('p', 'hint', 'Games: ' + a.games.hosted + ' hosted · ' + a.games.started + ' started · ' + a.games.completed + ' completed'),
      a.me ? null : el('div', 'tools',
        a.active ? button('Reset password', 'quiet', sure('Make a reset code for ' + a.nickname + '? You send them a link for choosing a new password. It works for 24 hours.', 'Make a code', 'account_reset', { id: a.id })) : null,
        a.active && a.role !== 'admin' ? button(a.reports ? 'Stop reports' : 'Allow reports', 'quiet', function (b) {
          var top = window.scrollY;
          api('account_reports', { id: a.id, allow: !a.reports }).then(function (r) { drawAccounts(r); window.scrollTo(0, top); }, problem(b));
        }) : null,
        a.active ? button('Make ' + (other === 'admin' ? 'an admin' : 'a host only'), 'quiet',
          sure(other === 'admin' ? 'Make ' + a.nickname + ' an admin? They will be able to see every question and change accounts.' : 'Make ' + a.nickname + ' a host only? They will no longer be able to use this page.',
            'Change it', 'account_role', { id: a.id, role: other })) : null,
        button(a.active ? 'Switch off' : 'Switch on', 'quiet', a.active
          ? sure('Switch off ' + a.nickname + '? They will be signed out and can\'t run games.', 'Switch off', 'account_active', { id: a.id, active: false })
          : function (b) { api('account_active', { id: a.id, active: true }).then(drawAccounts, problem(b)); })));
  }

  /* ---------- Games ---------- */

  var MODES = { bluff: 'Bluff', quick: 'Quick quiz', master: 'QuizMaster' };
  var GROUPS = [
    ['current', 'Current', 'Being played, or waiting to start', 'No games at the moment.'],
    ['completed', 'Completed', 'Played to the end', 'No games have been played to the end in the last 30 days.'],
    ['partial', 'Partial', 'Ended early or abandoned', 'No unfinished games in the last 30 days.']
  ];
  var folds = { current: true };

  function showGames(anchor) { api('games').then(drawGames, problem(anchor && anchor.nodeType ? anchor : null)); }

  function drawGames(r) {
    page('Games', [el('p', 'hint', 'Games are kept for 30 days. One with no activity for two hours counts as abandoned.'),
      el('div', 'tools', button('Refresh', 'quiet', showGames)),
      GROUPS.map(function (g) {
        var list = r.games.filter(function (x) { return x.status === g[0]; });
        var box = el('details', 'fold', el('summary', '', g[1] + ' (' + list.length + ') ', el('small', '', g[2])),
          list.length ? el('ul', 'questions', list.map(game)) : el('p', 'hint', g[3]));
        box.open = !!folds[g[0]];
        box.ontoggle = function () { folds[g[0]] = box.open; };
        return box;
      })]);
  }

  /** A player's name, with their account's nickname if that is different. */
  function person(p) {
    return p.name + (p.account && p.account.toLowerCase() !== p.name.toLowerCase() ? ' (' + p.account + ')' : '');
  }

  function progress(g) {
    var unit = g.mode === 'master' ? 'round' : 'question';
    if (g.lobby) return 'Waiting to start';
    if (g.status === 'completed') return Dom.plural(g.of, unit);
    return (g.status === 'current' ? 'On ' : 'Stopped at ') + unit + ' ' + g.at + ' of ' + g.of;
  }

  function winner(g) {
    var list = g.teams.length ? g.teams : g.players;
    if (g.status !== 'completed' || !list[0].score) return null;
    var names = list.filter(function (x) { return x.rank === 1; }).map(function (x) { return g.teams.length ? TEAMS[x.team] + ' team' : x.name; });
    return el('p', '', (names.length > 1 ? 'Draw: ' : 'Winner: ') + names.join(' and '));
  }

  function game(g) {
    function line(x, label) {
      return el('li', '', el('span', '', (g.lobby || x.rank === null ? '' : x.rank + '. ') + label), g.lobby || x.score === null ? null : el('strong', '', number(x.score)));
    }
    return el('li', '', el('h2', '', g.title || 'Room ' + g.code),
      el('p', 'hint', [MODES[g.mode], progress(g), g.title ? 'room ' + g.code : '', Invites.when(g.startedAt || g.lastAt)].filter(Boolean).join(' · ')),
      g.host ? el('p', 'hint', (g.mode === 'master' ? 'Quizmaster: ' : 'Host: ') + person(g.host)) : null,
      winner(g),
      el('details', '', el('summary', '', Dom.plural(g.players.length, 'player') + (g.lobby ? '' : ' and scores')),
        g.teams.length && !g.lobby ? el('ul', 'tally', g.teams.map(function (t) { return line(t, TEAMS[t.team] + ' team'); })) : null,
        el('ul', 'tally', g.players.map(function (p) {
          return line(p, person(p) + (p.team ? ', ' + TEAMS[p.team] : '') + (p.left ? ', left early' : ''));
        }))));
  }

  /* ---------- Backups ---------- */

  function showBackup() {
    page('Download a backup', [
      el('p', '', 'This saves every question and answer, including family ones, in a file on this device.'),
      el('p', '', 'Pictures and sounds aren\'t in the file. A question that has one can be restored only while it is still stored, which may be as little as a day after the question is deleted.'),
      el('p', '', 'Keep the file private, and don\'t open it if you want to play.'),
      button('Download', '', function (b) { api('list').then(function (r) { save(r.questions); }, problem(b)); })]);
  }

  function save(all) {
    var a = el('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(all, null, 2)], { type: 'application/json' }));
    a.download = 'quizgame-questions-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
  }

  function showRestore() {
    var file = el('input');
    file.type = 'file';
    file.accept = '.json';
    file.hidden = true;
    var result = el('p', '');
    result.setAttribute('role', 'status');
    var choose = button('Choose a file', '', function () { file.click(); });
    file.onchange = function () {
      if (!file.files[0]) return;
      result.textContent = '';
      file.files[0].text().then(function (text) {
        var list = JSON.parse(text);
        if (!Array.isArray(list)) throw new SyntaxError();
        return api('import', { questions: list }).then(function (r) {
          result.textContent = r.added ? Dom.plural(r.added, 'question') + ' added.' : 'Nothing was added, because every question in the file is already here.';
        });
      }).catch(function (e) {
        problem(choose)(e instanceof SyntaxError ? new Error('That file isn\'t a question backup') : e);
      });
      file.value = ''; // so that the same file can be chosen again
    };
    page('Restore a backup', [
      el('p', '', 'This adds questions from a backup file, the kind that "Download a backup" saves. Its name starts with quizgame-questions and ends in .json.'),
      el('ul', '',
        el('li', '', 'Only questions that aren\'t here already are added. Nothing here is changed or removed.'),
        el('li', '', 'Questions you have deleted since the backup come back.'),
        el('li', '', 'If you have changed the wording of a question since, the old version is added as well.'),
        el('li', '', 'Questions with a picture or sound are added only if it is still stored.'),
        el('li', '', 'Family questions are added only if that family is still set up.')),
      choose, file, result]);
    window.scrollTo(0, 0);
  }

  var SECTIONS = { accounts: showAccounts, games: showGames, questions: load, families: showFamilies, backup: showBackup, restore: showRestore };

  function start() {
    var section = SECTIONS[location.hash.slice(1)];
    if (!Account.get() || Account.get().role !== 'admin') needAccount();
    else if (section) section();
    else location.replace('index.html');
  }

  document.addEventListener('quizgame:account', start);
  window.addEventListener('hashchange', start);
  start();
})();
