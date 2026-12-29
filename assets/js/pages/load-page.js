/** Where hosts and admins load many questions at once from a spreadsheet, and remove ones they loaded. */
(function () {
  'use strict';

  var el = Dom.el;
  var button = Dom.button;
  var root = document.getElementById('app');
  var text = '';      // what was chosen or pasted
  var category = '';
  var files = {};     // chosen pictures and sounds, by file name in small letters

  function api(op, body) {
    var full = { token: Account.token(), op: op };
    Object.keys(body || {}).forEach(function (k) { full[k] = body[k]; });
    return WorkingIndicator.withWorking(QuizApi.call('bulk', full), 'One moment…');
  }

  function problem(anchor) {
    return function (e) {
      if (e.code === 'NOT_CONNECTED') return Account.forget(); // the page then asks for an account
      BriefMessage.show(e.message, anchor && document.body.contains(anchor) ? anchor : null, { durationMs: 3000, multiline: true });
    };
  }

  function page() {
    Dom.clear(root);
    Dom.add(root, [button('← Back to main page', 'link back', function () { location.href = 'index.html'; }), el('h1', '', 'Load questions'), Array.prototype.slice.call(arguments)]);
    window.scrollTo(0, 0);
  }

  function needAccount() {
    page(el('p', '', 'Connect with a host or admin account to load questions.'),
      button('Connect', '', function () { Account.connect('Loading questions needs a host or admin account.'); }));
  }

  /* ---------- Choosing ---------- */

  function home(r) {
    var file = el('input');
    file.type = 'file';
    file.accept = '.csv,.tsv,.tab,.txt,text/csv,text/tab-separated-values,text/plain,image/*,audio/*';
    file.multiple = true;
    file.hidden = true;
    var choose = button('Choose a file', '', function () { file.click(); });
    file.onchange = function () {
      var sheets = keepFiles(file.files);
      file.value = ''; // so that the same file can be chosen again
      if (sheets.length !== 1) return problem(choose)(new Error(sheets.length ? 'Choose one spreadsheet at a time' : 'Choose the spreadsheet too'));
      var chosen = sheets[0];
      if (/\.(xlsx?|ods|numbers)$/i.test(chosen.name)) return problem(choose)(new Error('Save the spreadsheet as CSV first, then choose that file'));
      category = category || chosen.name.replace(/\.[^.]*$/, '').replace(/[_-]+/g, ' ').slice(0, 30).trim();
      read(chosen).then(function (t) { check(t, choose); }, function () { problem(choose)(new Error('Couldn\'t read that file')); });
    };
    var paste = el('textarea');
    paste.id = 'paste';
    paste.rows = 5;
    paste.spellcheck = false;
    paste.value = text;
    var pasteLabel = el('label', '', 'Or copy the rows in your sheet and paste them here');
    pasteLabel.htmlFor = 'paste';
    var use = el('button', 'quiet', 'Check these rows');
    var form = el('form', '', pasteLabel, paste, use);
    form.onsubmit = function (event) {
      event.preventDefault();
      if (!paste.value.trim()) return BriefMessage.show('Paste some rows first', use, { durationMs: 1800 });
      check(paste.value, use);
    };
    page(el('p', '', 'Load your own questions from Google Sheets, Excel or any spreadsheet. Put one question on each row:'),
      el('table', 'example',
        el('tr', '', ['Question', 'Real answer', 'Fake answer', 'Fake answer'].map(function (t) { return el('th', '', t); })),
        el('tr', '', ['What did the test robot ask for?', 'A purple teapot', 'A blue hat', 'More oil'].map(function (t) { return el('td', '', t); }))),
      el('ul', '',
        el('li', '', 'Fake answers are optional, up to 10. The game uses them when players haven\'t made up enough of their own.'),
        el('li', '', 'Quick quiz only uses questions with at least 3 fake answers.'),
        el('li', '', 'To add a picture or sound, put its file name, such as cake.jpg or bell.mp3, in any column after the real answer. Then choose the sheet and those files together. The TV plays the first 10 seconds of a sound.'),
        el('li', '', 'Questions can be up to 120 characters, and answers up to 60.')),
      el('p', 'hint', 'In Google Sheets, choose File, Download, then Comma separated values (.csv).'),
      choose, file, form, sets(r.sets));
  }

  /** Remembers any pictures and sounds among the chosen files, and returns the others. */
  function keepFiles(list) {
    return Array.prototype.slice.call(list).filter(function (f) {
      if (!Picture.isFile(f)) return true;
      files[f.name.toLowerCase()] = f;
      return false;
    });
  }

  /** Spreadsheet programs on Windows may save in an older format than UTF-8. */
  function read(file) {
    return file.arrayBuffer().then(function (data) {
      var bytes = new Uint8Array(data);
      if (bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(data);
      try { return new TextDecoder('utf-8', { fatal: true }).decode(data); } catch (e) { return new TextDecoder('windows-1252').decode(data); }
    });
  }

  function sets(list) {
    if (!list.length) return null;
    return [el('h2', '', 'Questions you have loaded'), el('ul', 'questions', list.map(function (s) {
      return el('li', '', el('p', '', el('strong', '', s.category), ': ' + Dom.plural(s.count, 'question')),
        s.quick < s.count ? el('p', 'hint', s.quick ? s.quick + ' can be used in Quick quiz' : 'None can be used in Quick quiz') : null,
        el('div', 'tools', button('Remove them', 'quiet', function (b) {
          ConfirmDialog.show({ message: 'Remove the ' + Dom.plural(s.count, 'question') + ' you loaded in "' + s.category + '" for good?', confirmLabel: 'Remove', danger: true })
            .then(function (yes) { if (yes) api('remove', { category: s.category }).then(home, problem(b)); });
        })));
    }))];
  }

  /* ---------- Checking and loading ---------- */

  function check(rows, anchor) {
    text = rows;
    api('check', { text: rows }).then(review, problem(anchor));
  }

  function review(r) {
    var ready = r.added + r.updated;
    var back = button(ready ? 'Cancel' : 'Go back', 'quiet', open);
    var problems = r.problemCount ? el('div', '', el('h2', '', Dom.plural(r.problemCount, 'row') + ' to fix'),
      el('p', 'hint', ready ? 'These rows are left out. Fix them in your sheet and load it again whenever you like.' : 'Fix these in your sheet, then try again.'),
      el('ul', '', r.problems.map(function (p) { return el('li', '', 'Row ' + p.row + ': ' + p.message); })),
      r.problemCount > r.problems.length ? el('p', 'hint', 'And ' + (r.problemCount - r.problems.length) + ' more.') : null) : null;
    var skipped = r.skipped ? el('p', '', Dom.plural(r.skipped, 'question is', 'questions are') + ' already in the library, so ' + (r.skipped === 1 ? 'it stays' : 'they stay') + ' as before.') : null;
    if (!ready) return page(el('p', '', r.skipped || r.problemCount ? 'There is nothing new to load.' : 'There are no questions in that.'), skipped, problems, back);

    var missing = r.pictures.filter(function (name) { return !files[name]; });
    var more = el('input');
    more.type = 'file';
    more.accept = 'image/*,audio/*';
    more.multiple = true;
    more.hidden = true;
    more.onchange = function () { keepFiles(more.files); review(r); };
    var pictures = !r.pictures.length ? null : [
      el('p', '', missing.length ? (r.pictures.length - missing.length) + ' of ' + Dom.plural(r.pictures.length, 'file') + ' chosen.' : Dom.plural(r.pictures.length, 'picture or sound file', 'picture and sound files') + ' chosen.'),
      missing.length ? [el('p', 'flag', 'Still needed: ' + missing.slice(0, 10).join(', ') + (missing.length > 10 ? ' and ' + (missing.length - 10) + ' more' : '') + '. Questions are left out if their file is missing.'),
        button('Choose files', 'quiet', function () { more.click(); }), more] : null];

    var input = el('input');
    input.id = 'category';
    input.maxLength = 30;
    input.autocomplete = 'off';
    input.value = category;
    var label = el('label', '', 'Category, for example Christmas 2026');
    label.htmlFor = 'category';
    var loadLabel = missing.length ? 'Load the questions' : 'Load ' + Dom.plural(ready, 'question');
    var go = el('button', 'big', loadLabel);
    var form = el('form', '', label, input, el('p', 'hint', 'To play only these questions, choose this category in the game\'s settings.'), go);
    form.onsubmit = function (event) {
      event.preventDefault();
      category = input.value.trim();
      if (!category) return BriefMessage.show('Type a category first', go, { durationMs: 1800 });
      go.disabled = true;
      sendPictures(r.pictures.filter(function (name) { return files[name]; }), go).then(function (stored) {
        go.textContent = 'Loading…';
        return api('load', { text: text, category: category, pictures: stored });
      }).then(function (done) {
        text = category = '';
        files = {};
        home(done);
        BriefMessage.show(Dom.plural(done.added + done.updated, 'question') + ' loaded', null, { durationMs: 2000 });
      }, function (e) {
        go.disabled = false;
        go.textContent = loadLabel;
        problem(go)(e);
      });
    };
    var e = r.example;
    page(el('p', '', el('strong', '', Dom.plural(ready, 'question') + ' ready to load.'), r.updated ? ' ' + r.updated + ' of them replace ones you loaded before.' : ''), skipped, pictures,
      el('div', 'secret', el('p', 'hint', 'Check that the columns are right. The first one is:'), el('p', '', e.text),
        el('p', '', 'Real answer: ', el('strong', '', e.answer)), el('p', '', 'Fake answers: ' + (e.samples.join(', ') || 'none'))),
      r.few ? el('p', 'hint', Dom.plural(r.few, 'question has', 'questions have') + ' fewer than 3 fake answers, so Quick quiz won\'t use ' + (r.few === 1 ? 'it.' : 'them.')) : null,
      form, back, problems);
  }

  /** Sends the pictures and sounds one by one. Any already sent are remembered, in case one fails and the person tries again. */
  function sendPictures(names, go) {
    var stored = {};
    return names.reduce(function (before, name, i) {
      return before.then(function () {
        var file = files[name];
        go.textContent = 'Adding file ' + (i + 1) + ' of ' + names.length + '…';
        return file.stored || Picture.send(file, { token: Account.token() });
      }).then(function (path) { stored[name] = files[name].stored = path; });
    }, Promise.resolve()).then(function () { return stored; });
  }

  function open() {
    if (!Account.get()) return needAccount();
    api('mine').then(home, function (e) {
      if (e.code === 'NOT_CONNECTED') return Account.forget();
      page(el('p', '', e.message), button('Try again', '', open));
    });
  }

  document.addEventListener('quizgame:account', open);
  open();
})();
