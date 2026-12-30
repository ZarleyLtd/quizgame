/** The Reports page: bugs and ideas sent with the report button. Admins see them all, and can correct, answer and delete them.
 * A host who may send reports sees only their own, and can correct or delete one until it has been looked at. */
(function () {
  'use strict';

  var el = Dom.el;
  var button = Dom.button;
  var root = document.getElementById('app');
  var STATUSES = [['new', 'New'], ['planned', 'Planned'], ['done', 'Done'], ['declined', 'Declined'], ['duplicate', 'Duplicate']];
  var PENS = [['yellow', '#facc15'], ['red', '#e11d48']];
  var MAX_PICTURES = 3;
  var status = 'all';
  var reports = [];
  var reviewer = false;

  function api(action, body, message) {
    var full = { token: Account.token() };
    Object.keys(body || {}).forEach(function (k) { full[k] = body[k]; });
    return WorkingIndicator.withWorking(QuizApi.call(action, full), message || 'One moment…');
  }

  function when(date) { return new Date(date).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }); }

  function statusName(key) { return STATUSES.filter(function (s) { return s[0] === key; })[0][1]; }

  function kindName(kind) { return kind === 'idea' ? 'Idea' : 'Bug'; }

  /* ---------- The list ---------- */

  function page(parts) {
    Dom.clear(root);
    Dom.add(root, [button('← Back to main page', 'link back', function () { location.href = 'index.html'; }), el('h1', '', 'Reports'), parts]);
  }

  function needAccount() {
    var me = Account.get();
    page([el('p', '', me ? 'You are connected as ' + me.nickname + '. This account can\'t send reports. An admin can allow it.' : 'Connect with an account that can send reports to use this page.'),
      me ? button('Change account', '', function () { Account.menu(); }) : button('Connect', '', function () { Account.connect('This page needs an account that can send reports.'); })]);
  }

  function load(before) {
    return api('listFeedback', { status: status, before: before }).then(function (r) {
      reviewer = r.canReview;
      reports = before ? reports.concat(r.reports) : r.reports;
      draw(r);
    }, function (e) {
      if (e.code === 'NOT_CONNECTED') return Account.forget(); // the page then asks for an account
      if (e.code === 'NOT_REPORTER') return needAccount();
      page([el('p', 'flag', e.message), button('Try again', 'quiet', function () { load(); })]);
    });
  }

  function draw(r) {
    var total = STATUSES.reduce(function (n, s) { return n + r.counts[s[0]]; }, 0);
    var select = el('select', '', [['all', 'All (' + total + ')']].concat(STATUSES.map(function (s) { return [s[0], s[1] + ' (' + r.counts[s[0]] + ')']; })).map(function (o) {
      var node = el('option', '', o[1]);
      node.value = o[0];
      node.selected = o[0] === status;
      return node;
    }));
    select.setAttribute('aria-label', 'Show');
    select.onchange = function () { status = select.value; load(); };
    page([el('p', 'hint', reviewer ? 'Bugs and ideas sent with the round button at the bottom left of each page. A report may show questions and answers.'
      : 'Bugs and ideas you have sent. To send another, tap the round button at the bottom left of any page.'), select,
      reports.length ? el('ul', 'questions', reports.map(item)) : el('p', '', status === 'all' ? 'No reports yet.' : 'No reports with this status.'),
      r.nextBefore ? button('Show older reports', 'quiet', function () { load(r.nextBefore); }) : null]);
  }

  function item(r) {
    var line = r.description.split('\n')[0];
    return el('li', '',
      el('p', 'hint', [kindName(r.kind), statusName(r.status), r.page || 'no page', r.reporterHandle, when(r.createdAt), r.imageCount ? Dom.plural(r.imageCount, 'picture') : ''].filter(Boolean).join(' · ')),
      el('p', '', line.length > 140 ? line.slice(0, 137) + '…' : line),
      r.reviewNote ? el('p', 'hint', 'Reply: ' + r.reviewNote) : null,
      el('div', 'tools', button('Open', 'quiet', function (b) {
        api('getFeedback', { id: r.id }).then(function (x) { show(x.report); }, function (e) {
          BriefMessage.show(e.message, b, { durationMs: 2500, multiline: true });
        });
      })));
  }

  /* ---------- One report ---------- */

  function field(label, input) {
    input.id = 'report-' + label.toLowerCase().replace(/[^a-z]+/g, '-');
    var l = el('label', '', label);
    l.htmlFor = input.id;
    return el('div', '', l, input);
  }

  function area(value, rows, most) {
    var node = el('textarea');
    node.rows = rows;
    node.maxLength = most;
    node.value = value || '';
    return node;
  }

  function captured(r) {
    var c = r.context || {};
    var facts = el('dl', 'fb-facts');
    function fact(name, value) { if (value) Dom.add(facts, [el('dt', '', name), el('dd', '', value)]); }
    fact('Report ID', r.id);
    fact('Address', r.url);
    fact('Version', r.appVersion);
    fact('Screen', (c.viewport || '?') + ' at ' + (c.devicePixelRatio || 1) + 'x' + (c.installedApp ? ', installed app' : ''));
    fact('Device', c.userAgent);
    fact('Open dialogs', (c.dialogs || []).map(function (d) { return d.title || 'untitled'; }).join(', '));
    (c.fields || []).forEach(function (f) { fact('Filled in: ' + f.label, f.value || 'nothing'); });
    fact('Marked on the screenshot', (c.marked || []).map(function (m) { return m.text || m.tag; }).join(', '));
    fact('Where in the game', c.page && JSON.stringify(c.page));
    return el('details', '', el('summary', '', 'What was captured'), facts, r.pageText ? el('pre', 'fb-text', r.pageText) : null);
  }

  function pageLink(r) {
    if (!/^https?:\/\//.test(r.url || '')) return null;
    var link = el('a', '', 'Open this page');
    link.href = r.url;
    return el('p', '', link);
  }

  function display(r, parts) {
    Account.show(kindName(r.kind) + ' from ' + r.reporterHandle, [el('p', 'hint', when(r.createdAt) + (r.page ? ' · ' + r.page + ' page' : '')), parts]);
    if (document.activeElement) document.activeElement.blur(); // no keyboard over the report
  }

  /** The sender's own report once it has been looked at, to read only. */
  function showReviewed(r) {
    display(r, [el('p', 'fb-words', r.description),
      el('div', 'fb-pictures', r.images.map(function (x) {
        if (!x.url) return el('p', 'hint', 'A picture is missing');
        var img = el('img');
        img.src = x.url;
        img.alt = 'A picture sent with the report';
        return el('figure', '', img);
      })), pageLink(r),
      el('p', '', el('strong', '', statusName(r.status))), r.reviewNote ? el('p', 'fb-words', 'Reply: ' + r.reviewNote) : null,
      captured(r), button('Close', 'link', Account.close)]);
  }

  function show(r) {
    if (!reviewer && r.status !== 'new') return showReviewed(r);
    var marked = {}; // place of a stored picture → the marked copy, sent on Save
    var added = [];
    var kinds = ['bug', 'idea'].map(function (k) {
      var input = el('input');
      input.type = 'radio';
      input.name = 'kind';
      input.value = k;
      input.checked = r.kind === k;
      return input;
    });
    var description = area(r.description, 5, 5000);
    var pictures = el('div', 'fb-pictures');
    var file = el('input');
    file.type = 'file';
    file.accept = 'image/*';
    file.hidden = true;
    var error = el('p', 'flag');
    error.setAttribute('role', 'alert');
    var state = el('select', '', STATUSES.map(function (s) {
      var node = el('option', '', s[1]);
      node.value = s[0];
      node.selected = s[0] === r.status;
      return node;
    }));
    var note = area(r.reviewNote, 3, 2000);
    var same = el('input');
    same.value = r.duplicateOf || '';
    var sameField = field('ID of the report it repeats', same);
    state.onchange = function () { sameField.hidden = state.value !== 'duplicate'; };
    state.onchange();

    function fail(e) { error.textContent = e.message; }

    function drawPictures() {
      Dom.clear(pictures);
      function one(src, changed, onMark, onRemove) {
        var img = el('img');
        img.src = src;
        img.alt = 'A picture sent with the report';
        var tools = el('div', 'tools', PENS.map(function (pen) {
          var b = button('Draw', 'quiet fb-pen', function () {
            FeedbackReport.markPicture(src, { color: pen[1] }).then(function (url) { if (url) { onMark(url); drawPictures(); } }).catch(fail);
          });
          b.style.setProperty('--pen', pen[1]);
          b.setAttribute('aria-label', 'Draw on it in ' + pen[0]);
          return b;
        }), onRemove ? button('Remove', 'quiet', onRemove) : null);
        var open = el('a', '', img);
        if (!changed) { open.href = src; open.target = '_blank'; open.rel = 'noopener'; }
        pictures.appendChild(el('figure', changed ? 'changed' : '', open, tools));
      }
      r.images.forEach(function (x, i) {
        if (!x.url) return pictures.appendChild(el('p', 'hint', 'A picture is missing'));
        one(marked[i] || x.url, !!marked[i], function (url) { marked[i] = url; });
      });
      added.forEach(function (src, i) {
        one(src, true, function (url) { added[i] = url; }, function () { added.splice(i, 1); drawPictures(); });
      });
      attach.hidden = r.images.length + added.length >= MAX_PICTURES;
    }
    var attach = button('Attach a picture', 'quiet', function () { file.click(); });
    file.onchange = function () {
      if (!file.files[0]) return;
      WorkingIndicator.withWorking(FeedbackReport.compressPicture(file.files[0]), 'Preparing the picture…')
        .then(function (url) { added.push(url); drawPictures(); }).catch(fail);
      file.value = '';
    };

    function save(b) {
      var kind = kinds[1].checked ? 'idea' : 'bug';
      var words = description.value.trim();
      var edit = { id: r.id };
      if (!words) return fail(new Error('Describe the bug or idea'));
      if (kind !== r.kind) edit.kind = kind;
      if (words !== r.description) edit.description = words;
      if (Object.keys(marked).length) edit.images = Object.keys(marked).map(function (i) { return { index: +i, base64: marked[i], mimeType: 'image/jpeg' }; });
      if (added.length) edit.addImages = added.map(function (url) { return { base64: url, mimeType: 'image/jpeg' }; });
      error.textContent = '';
      b.disabled = true;
      // The review goes first: if it is refused, the pictures aren't added twice on the next try.
      (reviewer ? api('setFeedbackStatus', { id: r.id, status: state.value, reviewNote: note.value, duplicateOf: state.value === 'duplicate' ? same.value.trim() : '' }, 'Saving…') : Promise.resolve())
        .then(function () { if (Object.keys(edit).length > 1) return api('editFeedback', edit, 'Saving…'); })
        .then(function () { Account.close(); return load(); })
        .catch(function (e) { b.disabled = false; fail(e); });
    }

    function remove(b) {
      ConfirmDialog.show({ message: 'Delete this report and its pictures for good?', confirmLabel: 'Delete', danger: true }).then(function (yes) {
        if (yes) api('deleteFeedback', { id: r.id }).then(function () { Account.close(); return load(); }).catch(fail);
      });
    }

    drawPictures();
    display(r, [
      el('div', 'fb-kind', kinds.map(function (k) { return el('label', '', k, kindName(k.value)); })),
      field('Description', description), pictures, attach, file, pageLink(r),
      reviewer ? [field('Status', state), sameField, field('Reply to the reporter', note),
      el('p', 'hint', 'Plan item or fix: ' + (r.planRef || 'none yet. The review fills this in'))] : null,
      captured(r), error, button('Save', '', save), button('Delete this report', 'quiet', remove), button('Close', 'link', Account.close)]);
  }

  function start() {
    if (!FeedbackReportConfig.canReport()) needAccount();
    else load();
  }

  document.addEventListener('quizgame:account', start);
  document.addEventListener('quizgame:reported', start);
  start();
})();
