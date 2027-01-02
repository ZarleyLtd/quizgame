/**
 * What the quizmaster sees: the question on the TV with its answer, what comes next, and everyone's answers to mark.
 * `game` comes from play-page.js: { view(), act(anchor, action, body), api(action, body), ask(message, label, danger), redraw() }
 */
(function (global) {
  'use strict';

  var el = Dom.el;
  var button = Dom.button;
  var FINAL = [5, 10, 15, 30, 60, 90, 120];

  function create(game) {
    var opened = {};     // questions the quizmaster has opened or closed, by id
    var unfolded = {};   // questions that were open when the checking began, which stay open as they are marked
    var finalSecs = FINAL.indexOf(Dom.store('final_secs')) >= 0 ? Dom.store('final_secs') : 5; // for the final countdown, as last chosen
    var past = null;     // an earlier round being looked at: { round, marking }

    function quiz() { return game.view().quiz; }
    function act(b, action, body) {
      var full = { round: quiz().round };
      Object.keys(body || {}).forEach(function (k) { full[k] = body[k]; });
      return game.act(b, action, full);
    }

    /** The answers on this screen now, so that one arriving at the last moment isn't accepted unseen. */
    function seen(questions) {
      var keys = {};
      questions.forEach(function (q) { keys[q.id] = q.answers.map(function (a) { return a.key; }); });
      return { seen: keys };
    }

    function about(q) {
      var img = null;
      if (q.picture) {
        img = el('img', 'picture small');
        img.src = q.picture;
        img.alt = 'The picture for this question';
      }
      return [el('p', '', q.text), q.sound ? el('p', 'hint', 'With a sound, which plays on the TV') : null, img,
        el('p', '', 'Answer: ', el('strong', 'gold', q.answer), q.accepted.length ? ' (or ' + q.accepted.join(', ') + ')' : ''),
        q.fact ? el('p', 'hint', q.fact) : null];
    }

    /* ---------- Marking ---------- */

    function answer(q, a, round) {
      var b = button('', 'mark ' + (a.ok ? 'right' : 'wrong') + (a.look ? ' look' : ''), function () {
        opened[q.id] = true; // it doesn't fold up when the next question comes
        act(b, 'quizMark', { round: round, id: q.id, key: a.key, ok: !a.ok }).then(function (next) {
          if (next && past && past.round === round) review(round);
        });
      });
      Dom.add(b, [el('span', 'tick', a.ok ? '✓' : '✗'), el('span', 'what', a.text, el('small', '', a.names.join(', '))),
        a.look ? el('span', 'badge', q.changed ? 'Changed' : 'Check') : null]);
      b.setAttribute('aria-label', a.text + ', from ' + a.names.join(', ') + '. Marked ' + (a.ok ? 'right' : 'wrong') + '. Tap to change');
      return b;
    }

    function state(q) {
      if (q.look) return el('span', 'badge', q.changed ? 'Changed' : q.look + ' to check');
      if (!q.answers.length) return el('small', '', 'No answers');
      return el('small', '', q.answers.filter(function (a) { return a.ok; }).reduce(function (n, a) { return n + a.names.length; }, 0) + ' right');
    }

    function question(q, open, round) {
      var current = game.view().stage === 'quiz' && round === quiz().round;
      var box = el('details', 'question-box' + (q.look ? ' look' : ''),
        el('summary', '', el('span', 'name', 'Question ' + q.no, el('span', 'closed', ': ' + q.text)), state(q)),
        about(q),
        q.answers.map(function (a) { return answer(q, a, round); }),
        q.missing.length ? el('p', 'hint', 'No answer: ' + q.missing.join(', ')) : null,
        q.look && round === quiz().round ? button('These marks are right', 'quiet', function (b) {
          var before = opened[q.id];
          opened[q.id] = false; // finished with, so it folds up
          act(b, 'quizSeen', seen([q])).then(function (next) { if (!next) opened[q.id] = before; });
        }) : null,
        current && q.no !== quiz().at && !quiz().closing ? button('Show it on the TV again', 'link', function (b) { act(b, 'quizShow', { to: q.no }); }) : null);
      box.dataset.id = q.id;
      box.open = opened[q.id] === undefined ? open : opened[q.id];
      // Only a tap counts, not the browser reporting how the box was drawn.
      box.querySelector('summary').onclick = function () { opened[q.id] = !box.open; };
      return box;
    }

    function review(round) {
      return game.api('quizReview', { round: round }).then(function (r) { past = r; game.redraw(); }, function () {});
    }

    function lookBack() {
      var done = quiz().checked.filter(function (r) { return r !== quiz().round || game.view().stage === 'scores'; });
      if (!done.length) return null;
      var select = el('select', '', el('option', '', 'Choose a round'), done.map(function (r) {
        var o = el('option', '', 'Round ' + r);
        o.value = r;
        o.selected = !!past && past.round === r;
        return o;
      }));
      select.options[0].value = '';
      select.onchange = function () {
        if (select.value) return review(Number(select.value));
        past = null;
        game.redraw();
      };
      return [el('label', 'row', el('span', '', 'Look back or change a mark'), select),
        past ? past.marking.map(function (q) { return question(q, false, past.round); }) : null];
    }

    /* ---------- Stages ---------- */

    function title() {
      return el('h2', '', 'Round ' + quiz().round + ' of ' + quiz().rounds + ': ' + quiz().category);
    }

    function complete(style, left) {
      return button('Complete the round', style, function (b) {
        game.ask((left ? Dom.plural(left, 'question has', 'questions have') + ' not been shown and will be left out. ' : '') + 'Complete round ' + quiz().round + '? Nobody can change their answers after this.', 'Complete it')
          .then(function (yes) { if (yes) act(b, 'quizComplete'); });
      });
    }

    /** After the last question: a last chance for everyone to change their answers, then the round locks by itself. */
    function closing() {
      if (quiz().closing) {
        return [el('p', '', 'The final countdown is on the TV and everyone\'s phones. The answers lock when it ends.'),
          button('Stop the countdown', 'quiet', function (b) { act(b, 'quizFinal', { secs: 0 }); }), complete('link', 0)];
      }
      var select = el('select', '', FINAL.map(function (n) {
        var o = el('option', '', n + ' seconds');
        o.value = n;
        o.selected = n === finalSecs;
        return o;
      }));
      select.onchange = function () {
        finalSecs = Number(select.value);
        Dom.store('final_secs', finalSecs);
      };
      return el('div', 'secret', el('p', 'hint', 'Give everyone a last chance to change their answers. They lock when the countdown ends.'),
        el('label', 'row', el('span', '', 'Final countdown'), select),
        button('Start the final countdown', 'big', function (b) { act(b, 'quizFinal', { secs: finalSecs }); }),
        complete('link', 0));
    }

    function asking() {
      var v = game.view();
      var list = v.marking;
      var now = list[quiz().at - 1];
      var next = list[quiz().shown];
      var left = quiz().count - quiz().shown;
      var secs = v.settings.quizSecs;
      return [title(),
        quiz().short && !quiz().shown ? el('p', 'flag', 'There are only ' + Dom.plural(quiz().count, 'unused question') + ' for this round.') : null,
        el('p', 'hint', now ? 'Question ' + now.no + ' of ' + quiz().count + ' is on the TV.' :
          'The TV is showing the name of the round.' + (secs ? ' Once you show question 1, the others follow by themselves. You can pause at any time.' : '')),
        quiz().timeUp && !quiz().closing ? el('p', 'flag', 'That was the last question. Answers can still be changed until the round is completed.') : null,
        next ? el('div', 'secret', el('p', 'hint', 'Next, question ' + next.no), about(next),
          button('Swap it for another', 'link', function (b) { act(b, 'quizSwap', { id: next.id }); })) : null,
        next ? button('Show question ' + next.no, 'big', function (b) { act(b, 'quizShow', { to: next.no }); }) : closing(),
        quiz().shown ? [el('h2', '', 'Answers so far'), el('p', 'hint', 'Green is right, red is wrong. Tap an answer to change it, for everyone who gave it.'),
          list.slice(0, quiz().shown).reverse().map(function (q) { return question(q, q.no === quiz().at, quiz().round); })] : null,
        next && quiz().shown ? complete('link', left) : null];
    }

    function checking() {
      var v = game.view();
      var look = v.marking.reduce(function (n, q) { return n + q.look; }, 0);
      return [title(),
        el('p', '', 'The answers are locked. ', look ? Dom.plural(look, 'answer') + ' for you to check.' : 'You have checked them all.'),
        el('p', 'hint', 'Green is right, red is wrong. Tap an answer to change it, for everyone who gave it.'),
        v.marking.map(function (q) {
          if (unfolded[q.id] === undefined || q.look) unfolded[q.id] = q.look > 0;
          return question(q, unfolded[q.id], quiz().round);
        }),
        el('h2', '', 'Scores for this round'),
        el('ol', 'tally', v.tally.map(function (t) { return el('li', '', el('span', '', t.name), el('strong', '', t.score)); })),
        button('Round checked: show the answers', 'big', function (b) { act(b, 'quizChecked', seen(v.marking)); })];
    }

    function answers() {
      var v = game.view();
      var now = v.marking[quiz().at - 1];
      var last = quiz().at >= quiz().count;
      return [title(), el('p', 'hint', 'The TV is showing answer ' + quiz().at + ' of ' + quiz().count + '.'),
        question(now, true, quiz().round),
        button(last ? 'Show the scores' : 'Next answer', 'big', function (b) { game.act(b, 'next', { stage: 'answers', roundNo: v.roundNo }); }),
        last ? null : button('Go straight to the scores', 'link', function (b) { act(b, 'quizScores'); })];
    }

    /** `category` draws the chooser for a round's category. */
    function scores(category) {
      var v = game.view();
      var next = quiz().round + 1;
      return [title(), el('p', '', 'The TV is showing the scores.'),
        quiz().last ? null : category(next, 'Round ' + next + ' questions'),
        button(quiz().last ? 'Show the final scores' : 'Start round ' + next, 'big', function (b) { game.act(b, 'next', { stage: 'scores', roundNo: v.roundNo }); }),
        lookBack()];
    }

    function draw(category) {
      var stage = game.view().stage;
      if (stage !== 'scores') past = null;
      return stage === 'quiz' ? asking() : stage === 'check' ? checking() : stage === 'answers' ? answers() : scores(category);
    }

    /** What the panel depends on, so that it is redrawn only when needed. */
    function looks() { return [game.view().stage, quiz(), game.view().marking, game.view().tally, past]; }

    return { draw: draw, looks: looks };
  }

  global.QuizMaster = { create: create };
})(window);
