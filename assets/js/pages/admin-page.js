/** Question library. Answers stay hidden until tapped, so the owner can still play. */
(function () {
  'use strict';

  var el = Dom.el;
  var button = Dom.button;
  var root = document.getElementById('app');
  var token = Dom.store('admin');
  var questions = [];
  var filter = 'all';
  var open = {};

  function api(op, body) {
    var full = { token: token, op: op };
    Object.keys(body || {}).forEach(function (k) { full[k] = body[k]; });
    return WorkingIndicator.withWorking(QuizApi.call('admin', full), 'One moment…');
  }

  function problem(anchor) {
    return function (e) {
      if (e.code === 'NOT_SIGNED_IN') {
        Dom.store('admin', null);
        return signIn(e.message);
      }
      BriefMessage.show(e.message, anchor, { durationMs: 2500, multiline: true });
    };
  }

  function signIn(note) {
    var input = el('input');
    input.type = 'password';
    input.id = 'password';
    input.autocomplete = 'current-password';
    var label = el('label', '', 'Admin password');
    label.htmlFor = 'password';
    var go = el('button', '', 'Sign in');
    var form = el('form', '', label, input, go);
    form.onsubmit = function (event) {
      event.preventDefault();
      QuizApi.call('adminLogin', { password: input.value }).then(function (r) {
        token = r.token;
        Dom.store('admin', token);
        load();
      }, problem(go));
    };
    Dom.clear(root);
    root.appendChild(el('h1', '', 'Questions'));
    if (note) root.appendChild(el('p', '', note));
    root.appendChild(form);
  }

  function load() {
    return api('list').then(function (r) {
      questions = r.questions;
      draw();
    }, problem(null));
  }

  /** Family questions appear only when chosen, so that nobody reads them by accident before a game. */
  function matches(q) {
    if (filter === 'flagged') return q.flags.length;
    if (filter.indexOf('family:') === 0) return q.family_id === filter.slice(7);
    if (q.family_id) return false;
    if (filter === 'off') return !q.active;
    return filter === 'all' || q.category === filter;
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
    select.onchange = function () { filter = select.value; draw(); };
    Dom.clear(root);
    [el('h1', '', 'Questions'), el('p', 'hint', 'Answers stay hidden until you tap Show, so that you can still play.'), select,
      el('div', 'tools', button('Families', 'quiet', showFamilies), button('Add a question', 'quiet', function () { edit({ accepted: [], samples: [], category: 'General' }); }),
        button('Download a backup', 'quiet', backup), restore(), button('Change password', 'quiet', password)),
      el('ul', 'questions', questions.filter(matches).map(item))
    ].forEach(function (n) { root.appendChild(n); });
  }

  function item(q) {
    var shown = open[q.id];
    return el('li', q.active ? '' : 'off',
      el('p', 'hint', (q.family ? 'Sent in by ' + (q.setter || 'someone') : q.category) + ' · used ' + Dom.plural(q.times_used, 'time') + (q.active ? '' : ' · switched off')),
      el('p', '', q.text),
      q.flags.length ? el('p', 'flag', 'Reported: ' + q.flags.join(', ')) : null,
      shown ? el('div', 'secret', el('p', '', 'Answer: ', el('strong', '', q.answer)), el('p', '', 'Samples: ' + q.samples.join(', ')),
        q.fact ? el('p', '', q.fact) : null, q.source_url ? source(q.source_url) : null) : null,
      el('div', 'tools',
        button(shown ? 'Hide' : 'Show', 'quiet', function () { open[q.id] = !shown; draw(); }),
        shown ? button('Edit', 'quiet', function () { edit(q); }) : null,
        q.flags.length ? button('It\'s fine', 'quiet', function (b) { api('resolve', { id: q.id }).then(load, problem(b)); }) : null,
        button(q.active ? 'Switch off' : 'Switch on', 'quiet', function (b) { api('active', { id: q.id, active: !q.active }).then(load, problem(b)); })));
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
    var form = el('form', '', field('text', 'Question', q.text, 3), field('answer', 'Real answer', q.answer),
      field('accepted', 'Other ways to say it, one per line', q.accepted.join('\n'), 3),
      field('samples', 'Sample wrong answers, one per line (3 to 5)', q.samples.join('\n'), 5),
      field('category', 'Category', q.category), field('fact', 'Fact to show at the reveal (optional)', q.fact, 2),
      field('source_url', 'Source link (optional)', q.source_url), save, button('Cancel', 'quiet', draw));
    form.onsubmit = function (event) {
      event.preventDefault();
      var next = {
        id: q.id, text: fields.text.value.trim(), answer: fields.answer.value.trim(), accepted: lines('accepted'), samples: lines('samples'),
        category: fields.category.value.trim() || 'General', fact: fields.fact.value.trim() || null, source_url: fields.source_url.value.trim() || null
      };
      if (!next.text || !next.answer || next.samples.length < 3) {
        return BriefMessage.show('It needs a question, an answer and at least 3 wrong answers', save, { durationMs: 2500, multiline: true });
      }
      api('save', { question: next }).then(load, problem(save));
    };
    Dom.clear(root);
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
    Dom.clear(root);
    Dom.add(root, [el('h1', '', 'Families'),
      el('p', 'hint', 'Send people the link so that they can send in questions. The host types the code in the lobby to use them.'),
      el('ul', 'questions', r.families.map(family)), form, button('Back to questions', 'quiet', load)]);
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

  function backup() {
    var a = el('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(questions, null, 2)], { type: 'application/json' }));
    a.download = 'quizgame-questions-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
  }

  function restore() {
    var file = el('input');
    file.type = 'file';
    file.accept = '.json';
    file.hidden = true;
    var b = button('Load from a file', 'quiet', function () { file.click(); });
    file.onchange = function () {
      if (!file.files[0]) return;
      file.files[0].text().then(function (text) {
        return api('import', { questions: JSON.parse(text) });
      }).then(function (r) {
        return load().then(function () { BriefMessage.show(Dom.plural(r.added, 'question') + ' added', null, { durationMs: 2000 }); });
      }).catch(function (e) {
        problem(b)(e instanceof SyntaxError ? new Error('That file isn\'t a question backup') : e);
      });
    };
    return el('span', '', b, file);
  }

  function password() {
    var input = el('input');
    input.type = 'password';
    input.id = 'new-password';
    input.autocomplete = 'new-password';
    var label = el('label', '', 'New password (at least 8 characters)');
    label.htmlFor = 'new-password';
    var save = el('button', '', 'Change password');
    var form = el('form', '', label, input, save, button('Cancel', 'quiet', draw));
    form.onsubmit = function (event) {
      event.preventDefault();
      if (input.value.length < 8) return BriefMessage.show('Use at least 8 characters', save, { durationMs: 2000 });
      api('password', { password: input.value }).then(function () {
        draw();
        BriefMessage.show('Password changed', null, { durationMs: 1500 });
      }, problem(save));
    };
    Dom.clear(root);
    root.appendChild(el('h1', '', 'Change password'));
    root.appendChild(form);
  }

  if (token) load();
  else signIn();
})();
