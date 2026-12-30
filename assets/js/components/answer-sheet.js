/**
 * A player's answers to one round in QuizMaster mode: a page for each question, which they swipe between.
 * Answers are saved as they are typed. In team play the whole team shares a sheet, so a teammate's changes appear too.
 */
(function (global) {
  'use strict';

  var el = Dom.el;
  var button = Dom.button;
  var SAVE_AFTER_MS = 700;
  var STILL_TYPING_MS = 4000;

  /** save(question id, text) → Promise. now() is the server's time. */
  function create(save, now) {
    var pages = [];
    var view = null;
    var current = 0;
    var lastKey = 0;
    var pills = el('div', 'pills');
    var strip = el('div', 'pages');
    var back = button('← Back', 'quiet', function () { go(current - 1); });
    var next = button('Next →', 'quiet', function () { go(waiting() || current + 1); });
    var node = el('section', 'paper', pills, strip, el('div', 'turn', back, next));

    /** The questions whose turn on the TV has come. */
    function ready() { return pages.filter(function (p) { return p.q && now() >= p.q.from; }).length; }

    /** The newest question's place, if this person was busy with another when it came and hasn't answered it. */
    function waiting() {
      var newest = ready() - 1;
      return isOpen() && newest > current && !pages[newest].input.value.trim() ? newest : 0;
    }

    function isOpen() { return view && view.stage === 'quiz'; }

    function go(i, still) {
      if (i < 0 || i >= pages.length) return;
      if (pages[current]) flush(pages[current]);
      current = i;
      strip.scrollTo({ left: pages[i].node.offsetLeft - strip.offsetLeft, behavior: still ? 'auto' : 'smooth' });
      marks();
    }

    var settling = null;
    strip.addEventListener('scroll', function () {
      clearTimeout(settling);
      settling = setTimeout(function () {
        var i = Math.round(strip.scrollLeft / (strip.clientWidth || 1));
        if (i === current || !pages[i]) return;
        flush(pages[current]);
        current = i;
        marks();
      }, 120);
    });

    /* ---------- Saving ---------- */

    function flush(p) {
      clearTimeout(p.timer);
      if (!p.dirty || p.saving || !isOpen()) return;
      var text = p.input.value;
      p.saving = true;
      p.dirty = false;
      say(p, 'Saving…');
      save(p.q.id, text).then(function () {
        p.saving = false;
        if (p.dirty) return later(p);
        say(p);
      }, function (e) {
        p.saving = false;
        if (e.code === 'TOO_LATE') return say(p, 'Too late, this round has closed');
        p.dirty = true;
        say(p, 'Not saved yet. Trying again…');
        p.timer = setTimeout(function () { flush(p); }, 2000);
      });
    }

    function later(p) {
      clearTimeout(p.timer);
      p.timer = setTimeout(function () { flush(p); }, SAVE_AFTER_MS);
    }

    function say(p, text) {
      p.status.textContent = text || (!p.input.value.trim() ? '' : p.q.by ? 'Saved. Last changed by ' + p.q.by : 'Saved');
    }

    /* ---------- Drawing ---------- */

    function page(i) {
      var p = { node: el('div', 'page'), looks: '' };
      p.input = el('textarea');
      p.input.id = 'sheet-' + i;
      p.input.rows = 2;
      p.input.maxLength = 60;
      p.input.autocomplete = 'off';
      p.status = el('p', 'hint saved');
      p.status.setAttribute('role', 'status');
      p.input.oninput = function () {
        lastKey = Date.now();
        p.dirty = true;
        later(p);
        marks();
      };
      p.input.onblur = function () { flush(p); };
      p.input.onkeydown = function (e) {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        flush(p);
        if (current + 1 < ready()) go(current + 1); else p.input.blur();
      };
      strip.appendChild(p.node);
      return p;
    }

    /** The question itself, redrawn only when something in it changes, so that typing isn't interrupted. */
    function fill(p, i) {
      var q = p.q;
      var seen = q && now() >= q.from;
      var looks = JSON.stringify([seen, isOpen(), q && [q.id, q.answer, isOpen() ? '' : q.mine]]);
      if (looks === p.looks) return;
      p.looks = looks;
      Dom.clear(p.node);
      var heading = el('p', 'hint', 'Question ' + (i + 1) + ' of ' + view.quiz.count);
      if (!q || (!seen && isOpen())) {
        return Dom.add(p.node, [heading, el('p', 'watch', q ? (q.sound ? 'Watch and listen to the TV' : 'Watch the TV') : 'Not asked yet')]);
      }
      var img = null;
      if (q.picture) {
        img = el('img', 'picture');
        img.src = q.picture;
        img.alt = 'The picture for this question';
      }
      var parts = [heading, el('h2', '', q.text), img];
      if (isOpen()) {
        var label = el('label', '', view.me.team ? 'Your team\'s answer' : 'Your answer');
        label.htmlFor = p.input.id;
        parts.push(label, p.input, p.status);
      } else {
        var shown = q.answer && seen;
        parts.push(el('p', 'verdict' + (!shown ? '' : q.right ? ' right' : ' wrong'), q.mine || 'No answer', shown ? el('strong', '', q.right ? ' ✓' : ' ✗') : null),
          shown ? el('p', '', 'The answer: ', el('strong', '', q.answer)) : null);
      }
      Dom.add(p.node, parts);
    }

    function marks() {
      Dom.clear(pills);
      pages.forEach(function (p, i) {
        var seen = p.q && now() >= p.q.from;
        var answered = p.q && (isOpen() ? p.input.value.trim() : p.q.mine);
        var state = !p.q ? ' later' : !seen && isOpen() ? ' asking' : p.q.answer && seen ? (p.q.right ? ' right' : ' wrong') : answered ? ' done' : '';
        var b = button(i + 1, 'pill' + state + (i === current ? ' here' : ''), function () { go(i); });
        b.setAttribute('aria-label', 'Question ' + (i + 1) + (!p.q ? ', not asked yet' : answered ? ', answered' : ', no answer'));
        if (i === current) b.setAttribute('aria-current', 'true');
        pills.appendChild(b);
      });
      back.disabled = current === 0;
      next.textContent = waiting() ? 'Question ' + (waiting() + 1) + ' →' : 'Next →';
      next.className = waiting() ? '' : 'quiet';
      next.disabled = current >= pages.length - 1;
    }

    /** Takes a teammate's change, or an answer from before a reload, but never an older copy of this person's own typing. */
    function take(p) {
      if (!p.q || p.dirty || p.saving || p.q.at < (p.at || 0)) return;
      p.at = p.q.at;
      if (p.input.value.trim() !== p.q.mine) p.input.value = p.q.mine;
      say(p);
    }

    var readied = -1;
    function update(v) {
      view = v;
      while (pages.length < v.quiz.count) pages.push(page(pages.length));
      while (pages.length > v.quiz.count) strip.removeChild(pages.pop().node);
      pages.forEach(function (p, i) { p.q = v.sheet[i] || null; take(p); });
      tick(true);
    }

    /** Call often: a question opens on the phone when the TV has finished asking it. */
    function tick(force) {
      if (!view) return;
      // The answers are about to lock, so save what is being typed.
      if (view.quiz.closing && view.deadline && now() >= view.deadline) pages.forEach(flush);
      var count = ready();
      var fresh = count !== readied;
      if (!fresh && !force) return;
      pages.forEach(fill);
      if (fresh) {
        var first = readied < 0;
        readied = count;
        var typing = document.activeElement && strip.contains(document.activeElement) && Date.now() - lastKey < STILL_TYPING_MS;
        var target = isOpen() ? count - 1 : view.stage === 'answers' ? view.quiz.at - 1 : 0;
        if (!first && isOpen() && navigator.vibrate) { try { navigator.vibrate(80); } catch (e) {} }
        // Somebody in the middle of an answer isn't moved on.
        if (first || !typing) setTimeout(function () { go(Math.max(0, target), first); }, 0);
      }
      marks();
    }

    return { node: node, update: update, tick: tick };
  }

  global.AnswerSheet = { create: create };
})(window);
