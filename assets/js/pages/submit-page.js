/** Where relatives send in their own questions. Each person sees only the ones they sent. */
(function () {
  'use strict';

  var el = Dom.el;
  var button = Dom.button;
  var root = document.getElementById('app');
  var key = Dom.param('family');
  var STORE = 'setter_' + key;
  var token = Dom.store(STORE);
  var me = null;

  function api(op, body) {
    var full = { op: op, key: key, token: token };
    Object.keys(body || {}).forEach(function (k) { full[k] = body[k]; });
    return WorkingIndicator.withWorking(QuizApi.call('setter', full), 'One moment…');
  }

  function problem(anchor) {
    return function (e) {
      if (e.code === 'NOT_SETTER') {
        token = null;
        Dom.store(STORE, null);
        return open();
      }
      BriefMessage.show(e.message, anchor && document.body.contains(anchor) ? anchor : null, { durationMs: 3000, multiline: true });
    };
  }

  function page() {
    Dom.clear(root);
    Dom.add(root, Array.prototype.slice.call(arguments));
    window.scrollTo(0, 0);
  }

  function retry(e) {
    var again = e.code === 'NO_FAMILY' ? null : button('Try again', '', open);
    page(el('h1', '', 'Send in questions'), el('p', '', e.message), again);
  }

  function open() {
    if (!key) return page(el('h1', '', 'Send in questions'), el('p', '', 'You need the link your family was given.'));
    if (token) return api('state').then(home, function (e) { if (e.code === 'NOT_SETTER') problem()(e); else retry(e); });
    return api('info').then(join, retry);
  }

  /* ---------- First visit ---------- */

  function join(family) {
    var input = el('input');
    input.id = 'name';
    input.maxLength = 16;
    input.autocomplete = 'off';
    input.value = Dom.store('last_name') || '';
    var label = el('label', '', 'Your name');
    label.htmlFor = 'name';
    var go = el('button', '', 'Start');
    var form = el('form', '', label, input, go);
    form.onsubmit = function (event) {
      event.preventDefault();
      go.disabled = true;
      api('join', { name: input.value }).then(function (r) {
        token = r.token;
        Dom.store(STORE, token);
        Dom.store('last_name', input.value.trim());
        return api('state').then(home);
      }).catch(function (e) {
        go.disabled = false;
        if (e.code !== 'NAME_TAKEN') return problem(go)(e);
        if (!form.querySelector('.taken')) {
          form.appendChild(el('p', 'taken', 'Someone has already used that name. If it was you, open the link on the phone you used then. ' +
            'If you can\'t, ask whoever sent you the link to let you back in. Otherwise, add an initial to your name.'));
        }
      });
    };
    page(el('h1', '', family.name + ' questions'),
      el('p', '', 'Send in questions for a family game. You make up the wrong answers too, and score when they fool people.'),
      el('p', 'hint', 'Nobody playing sees your questions before the game.'), form);
  }

  /* ---------- Your questions ---------- */

  function home(state) {
    me = state;
    var mine = Dom.store('setters') || {};
    mine[me.familyId] = me.setterId; // lets the game recognise this phone
    Dom.store('setters', mine);
    page(el('h1', '', me.family + ' questions'),
      el('p', 'hint', 'Sent in by ' + me.name),
      button('Add a question', 'big', function () { edit({ accepted: [], samples: [] }); }),
      tips(),
      el('h2', '', me.questions.length ? 'Your ' + Dom.plural(me.questions.length, 'question') : 'No questions yet'),
      el('ul', 'questions', me.questions.map(item)));
  }

  function tips() {
    return el('details', '', el('summary', '', 'What makes a good question?'),
      el('p', '', 'Something true, surprising and hard to guess. Family stories work very well:'),
      el('p', 'hint', '"What did Uncle Joe once leave on the roof of the car?"'),
      el('p', '', 'You can add a picture too. Old family photos are perfect: "What happened just after this was taken?"'),
      el('p', '', 'Or add a sound of up to 10 seconds, which plays on the TV: "Whose laugh is this?"'),
      el('p', '', 'The real answer should be a few words, not a sentence.'),
      el('p', '', 'Make the wrong answers sound just as likely as the real one, and about the same length.'));
  }

  function item(q) {
    return el('li', '', el('p', '', q.text),
      el('p', 'hint', (!q.picture ? '' : Picture.isSoundName(q.picture) ? 'Has a sound. ' : 'Has a picture. ') + 'Answer: ' + q.answer + (q.played ? '. Already played.' : '')),
      el('div', 'tools', button('Edit', 'quiet', function () { edit(q); }), button('Remove', 'quiet', function (b) {
        ConfirmDialog.show({ message: 'Remove this question?', confirmLabel: 'Remove', danger: true }).then(function (yes) {
          if (yes) api('remove', { id: q.id }).then(home, problem(b));
        });
      })));
  }

  /* ---------- Writing one ---------- */

  function edit(q) {
    var fields = [];
    function field(label, value, max, rows) {
      var input = el(rows ? 'textarea' : 'input');
      if (rows) input.rows = rows;
      input.maxLength = max;
      input.autocomplete = 'off';
      input.value = value || '';
      input.id = 'f' + fields.length;
      fields.push(input);
      var l = el('label', '', label);
      l.htmlFor = input.id;
      return { input: input, nodes: [l, input] };
    }
    var text = field('Question', q.text, 120, 3);
    var answer = field('Real answer', q.answer, 60);
    var samples = [0, 1, 2, 3, 4].map(function (i) {
      return field('Wrong answer ' + (i + 1) + (i > 2 ? ' (optional)' : ''), q.samples[i], 60);
    });
    var accepted = field('Other ways to say the real answer, one per line (optional)', q.accepted.join('\n'), 400, 2);
    var picture = Picture.picker(q, { setterToken: token }, problem);
    var fact = field('Something to add when the answer is shown (optional)', q.fact, 120, 2);
    var save = el('button', 'big', 'Save');
    var before = values();

    function values() {
      return {
        id: q.id, picture: picture.value(), text: text.input.value, answer: answer.input.value, fact: fact.input.value,
        samples: samples.map(function (s) { return s.input.value; }), accepted: accepted.input.value.split('\n')
      };
    }

    var form = el('form', '', text.nodes, picture.node, answer.nodes, samples.map(function (s) { return s.nodes; }), accepted.nodes,
      el('p', 'hint', 'If a player types one of these, they are asked for something else.'), fact.nodes, save,
      button('Cancel', 'quiet', function () {
        if (JSON.stringify(values()) === JSON.stringify(before)) return home(me);
        ConfirmDialog.show({ message: 'Leave without saving?', confirmLabel: 'Leave', danger: true }).then(function (yes) { if (yes) home(me); });
      }));
    form.onsubmit = function (event) {
      event.preventDefault();
      if (picture.busy()) return BriefMessage.show(picture.busy(), save, { durationMs: 1800 });
      save.disabled = true;
      api('save', { question: values() }).then(function (state) {
        home(state);
        BriefMessage.show('Saved', null, { durationMs: 1200 });
      }, function (e) {
        save.disabled = false;
        problem(save)(e);
      });
    };
    page(el('h1', '', q.id ? 'Edit question' : 'New question'), form);
  }

  open();
})();
