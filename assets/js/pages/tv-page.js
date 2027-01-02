/** The shared TV screen: a display only. Must work in Chromium 56, so old-style JavaScript. */
(function () {
  'use strict';

  var el = Dom.el;
  var number = Dom.number;
  var AUTHOR_AFTER_MS = 2500;
  var root = document.getElementById('screen');
  var brand = document.getElementById('brand');
  var soundButton = document.getElementById('sound'); // any click allows sound, so it needs no handler
  var clockNode = null;
  var view = null;
  var sync = null;
  var drawn = '';
  var scene = '';       // what is on screen, ignoring small changes such as who has answered
  var seen = {};        // chips already drawn in this scene
  var before = null;    // scores from before this question, so that the scoreboard can show what changed
  var named = '';       // the wrong answer whose author has been announced
  var lastTick = 0;
  var askedScene = '';  // the question last introduced
  var TALLY_MS = 4000;  // how long the final scores add up before the winner is announced
  var tally = {};
  var pictureNode = null;
  var typing = null;    // the question being typed out
  var voiceProblem = '';

  function resize() {
    document.documentElement.style.fontSize = Math.min(window.innerWidth / 100, window.innerHeight / 56.25) + 'px';
  }

  function folder() { return location.href.replace(/[^\/]*([?#].*)?$/, ''); }

  function qrCode(url) {
    var qr = qrcode(0, 'M');
    qr.addData(url);
    qr.make();
    var box = el('div', 'qr');
    box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
    return box;
  }

  /* ---------- Pieces ---------- */

  function chip(p, extra) {
    var key = p.id + (extra || '');
    var fresh = !seen[key] && extra !== ' waiting';
    seen[key] = true;
    return el('span', 'chip' + (p.team ? ' team-' + p.team : '') + (extra || '') + (fresh ? ' new' : ''), p.name);
  }

  function names(ids) {
    return ids.map(function (id) { return view.names[id] || '?'; });
  }

  function nameList(ids, most) {
    var list = names(ids);
    var max = most || 9;
    if (list.length > max) return list.slice(0, max - 1).join(', ') + ' and ' + (list.length - max + 1) + ' more';
    if (list.length < 2) return list.join('');
    return list.slice(0, -1).join(', ') + ' and ' + list[list.length - 1];
  }

  function isQuick() { return view.settings.mode === 'quick'; }

  function isMaster() { return view.settings.mode === 'master'; }

  function host() { return isMaster() ? view.quizmaster : view.players.filter(function (p) { return p.isHost; })[0]; }

  function isLast() { return view.roundNo >= view.settings.questions; }

  /** What the host has called this game, or nothing. */
  function gameName() { return view.settings.title ? el('p', 'game-name', view.settings.title) : null; }

  function header(withClock) {
    clockNode = withClock ? el('span', 'clock') : null;
    var doubled = !isMaster() && isLast() && view.settings.doubleFinal;
    return el('div', 'bar',
      el('div', 'where', gameName(),
        isMaster() ? el('span', '', 'Round ' + view.quiz.round + ' of ' + view.quiz.rounds + ': ' + view.quiz.category +
        (view.quiz.at && view.question && !view.quiz.closing ? '  ·  Question ' + view.quiz.at + ' of ' + view.quiz.count : '')) :
          el('span', '', 'Question ' + view.roundNo + ' of ' + view.settings.questions +
        (view.question && view.question.setBy ? ', set by ' + view.question.setBy : ''))),
      doubled ? el('span', 'double', 'Double points') : null,
      host() ? null : el('span', 'double', 'Needs a host'),
      el('span', 'room', 'Room ' + view.code),
      clockNode);
  }

  /** The question's picture, or nothing. The same node is used each time, so that it doesn't flicker when redrawn. */
  function picture() {
    var url = view.question.picture;
    if (!url) return null;
    if (!pictureNode || pictureNode.url !== url) {
      pictureNode = el('div', 'picture');
      pictureNode.url = url;
      pictureNode.style.backgroundImage = 'url("' + url + '")';
    }
    return pictureNode;
  }

  /** Puts the picture, if there is one, beside everything below the question. */
  function beside(parts, narrow) {
    var side = picture();
    return side ? [parts[0], parts[1], el('div', 'split' + (narrow ? ' narrow' : ''), el('div', 'main', parts.slice(2)), side)] : parts;
  }

  /* ---------- Stages ---------- */

  var GAMES = { bluff: ['Bluff', 'Make up answers and fool each other'], quick: ['Quick quiz', 'Choose the right answer'],
    master: ['QuizMaster', 'A pub quiz, with a host in charge'] };

  function facts(list) {
    return el('div', 'games', list.map(function (g) { return el('p', '', el('strong', '', g[0]), g[1]); }));
  }

  function someOf(list) {
    return list.length > 5 ? list.slice(0, 4).join(', ') + ' and ' + (list.length - 4) + ' more' : list.join(', ');
  }

  function seconds(n) { return n ? n + ' seconds' : 'no limit'; }

  /** What the questions are about: one line for the whole game, or for each round in QuizMaster mode. */
  function subjects() {
    var s = view.settings;
    if (!isMaster()) {
      return (view.family && s.source === 'family' ? view.family.name + ' family questions first, then: ' : 'Questions about: ') +
        (s.categories.length ? someOf(s.categories) : 'a bit of everything');
    }
    var rounds = [];
    for (var i = 0; i < s.rounds; i++) {
      var c = s.roundCategories[i];
      rounds.push(c === '*family' ? (view.family ? view.family.name + ' family' : 'Family') + ' questions' : c || 'Mixed');
    }
    if (rounds.every(function (c) { return c === rounds[0]; })) return (rounds.length > 1 ? 'Every round: ' : 'Round 1: ') + rounds[0];
    return 'Rounds:  ' + rounds.map(function (c, n) { return (n + 1) + '. ' + c; }).join('  ·  ');
  }

  /** The ways to play, until there is a host. Then what the host has chosen so far, which changes as they do. */
  function choices() {
    var s = view.settings;
    if (!host()) return facts([GAMES.bluff, GAMES.quick, GAMES.master]);
    var length = isMaster() ? [Dom.plural(s.rounds, 'round') + ' of ' + Dom.plural(s.perRound, 'question'), 'Time to answer: ' + seconds(s.quizSecs)]
      : [Dom.plural(s.questions, 'question'), isQuick() ? 'Time to answer: ' + seconds(s.quickSecs) : 'Time to write: ' + seconds(s.writeSecs)];
    return [facts([GAMES[s.mode], length, s.teams ? [s.teams + ' teams', isMaster() ? 'One answer sheet each' : 'Choose yours on your phone'] : ['No teams', 'Everyone for themselves']]),
      el('p', 'subjects', subjects())];
  }

  /** Whether the question is still being asked, or everything for this stage is on screen. */
  function askingAt() {
    return sync.now() < (view.stage !== 'vote' ? view.startAt : view.answersAt) ? { step: 'ask' } : { step: 'go' };
  }

  /** The question, typed out letter by letter. The rest is there but unseen, so the lines don't move about. */
  function question(className) {
    var text = view.question.text;
    if (view.letterMs === 0 && sync.now() >= view.questionAt) return el('h2', className, text);
    if (view.letterMs && sync.now() >= view.questionAt + text.length * view.letterMs) return el('h2', className, text);
    typing = { text: text, shown: el('span', 'typed'), rest: el('span', 'untyped', text), count: 0 };
    typing.node = el('h2', className + ' typing still', typing.shown, typing.rest);
    type(true);
    return typing.node;
  }

  function type(quiet) {
    if (!typing) return;
    var since = sync.now() - view.questionAt;
    var length = typing.text.length;
    var count = since < 0 ? 0 : view.letterMs ? Math.min(length, Math.floor(since / view.letterMs)) : length;
    if (count === typing.count) return;
    if (!quiet && count % 2 && typing.text.charAt(count - 1) !== ' ') sound('type');
    typing.count = count;
    typing.shown.textContent = typing.text.slice(0, count);
    typing.rest.textContent = typing.text.slice(count);
    if (count === length) {
      typing.node.className = typing.node.className.replace(' typing', '');
      typing = null;
    }
  }

  function lobby() {
    var byJoin = view.players;
    var people;
    if (view.settings.teams) {
      people = el('div', 'team-columns' + (byJoin.length > 14 ? ' small' : '') + (['', '', ' two', '', ' four', ' six', ' six'][view.settings.teams] || ''));
      for (var t = 1; t <= view.settings.teams; t++) {
        var members = byJoin.filter(function (p) { return p.team === t; });
        people.appendChild(el('div', 'team-box team-' + t, el('h3', '', TEAMS[t] + ' ', el('small', '', members.length)),
          members.map(function (p) { return el('p', '', p.name); })));
      }
    } else {
      people = el('div', 'chips' + (byJoin.length > 14 ? ' small' : ''), byJoin.map(function (p) { return chip(p); }));
    }
    var leader = host();
    return [
      el('div', 'columns',
        el('div', 'join',
          qrCode(folder() + 'play.html?room=' + view.code),
          el('p', '', 'Scan, or on your phone go to'),
          el('p', 'address', folder().replace(/^https?:\/\//, '').replace(/\/$/, '')),
          el('p', 'code', view.code)),
        el('div', 'people',
          el('div', 'brand-space'), // the heading sits here, outside the parts that are redrawn
          gameName(),
          el('p', 'lead', view.players.length ? Dom.plural(view.players.length, 'player') + ' in' : 'Waiting for the first player'),
          people)),
      view.players.length > 25 ? null : choices(), // a crowd's names need the room
      el('p', 'foot dim', voiceProblem || (leader ? leader.name + (isMaster() ? ' is the quizmaster' : ' starts the game') : 'Waiting for someone with a host account to run the game'))
    ];
  }

  /** Who has answered. A crowd's names would cover a question that has a picture, so then it is only a number. */
  function answered(list, done) {
    if (view.question.picture && list.length > 12) {
      return el('p', 'progress', list.filter(function (x) { return done.indexOf(x.id) >= 0; }).length + ' of ' + list.length + ' have answered');
    }
    return el('div', 'chips small', list.map(function (x) { return chip(x, done.indexOf(x.id) >= 0 ? ' done' : ' waiting'); }));
  }

  function write(at) {
    var asking = at.step === 'ask' ? ' unseen' : '';
    var done = view.progress.done;
    var side = picture();
    var middle = el('div', 'middle', question('question'), el('p', 'lead' + asking, 'Make up an answer that sounds true'));
    return [
      header(true),
      side ? el('div', 'split asking', el('div', 'main', middle), side) : middle,
      answered(view.players.filter(function (p) { return p.id !== view.sittingOut; }), done)
    ];
  }

  function vote(at) {
    var many = view.options.length > 9;
    var size = view.question.text.length > 80 || view.question.picture ? 'lengthy' + (many ? ' packed' : '') : '';
    if (at.step === 'ask') return beside([header(true), isQuick() ? question(size) : el('h2', size, view.question.text)]);
    return beside([
      header(true),
      el('h2', size, view.question.text),
      el('ul', 'answers' + (many ? ' packed' : view.options.length > 6 ? '' : ' roomy'), view.options.map(function (o) {
        return el('li', o.text.length > 32 ? 'long' : '', o.text);
      })),
      el('p', 'progress', (isQuick() ? '' : 'Which one is true?  ') + view.progress.done.length + ' of ' + view.progress.expected + (isQuick() ? ' have answered' : ' have voted'))
    ], many);
  }

  /* QuizMaster mode */

  function quiz(at) {
    var q = view.quiz;
    if (!view.question) {
      return [header(false), el('div', 'middle', el('p', 'lead', 'Round ' + q.round + (q.last && q.rounds > 1 ? ', the last one' : '')), el('h2', 'question', q.category),
        el('p', 'lead', Dom.plural(q.count, 'question')))];
    }
    if (q.closing) {
      var bar = header(false);
      clockNode = el('p', 'clock final');
      return [bar, el('div', 'middle', el('h2', 'question', 'Last chance to change your answers!'), clockNode,
        el('p', 'lead', 'Answers lock when the countdown ends'))];
    }
    var done = view.progress.done;
    var side = picture();
    var middle = el('div', 'middle', question('question'), el('p', 'lead' + (at.step === 'ask' ? ' unseen' : ''), view.quiz.timeUp ? 'That was the last question. Finish your answers!' : 'Type your answer on your phone'));
    return [header(true), side ? el('div', 'split asking', el('div', 'main', middle), side) : middle,
      answered(view.entrants, done)];
  }

  function check() {
    return [header(false), el('div', 'middle', el('h2', 'question', 'Round ' + view.quiz.round + ' is complete'),
      el('p', 'lead', (view.quizmaster ? view.quizmaster.name : 'The quizmaster') + ' is checking the answers'))];
  }

  function answers(at) {
    var parts = [header(false), el('h2', 'faded', view.question.text)];
    var a = view.answer;
    if (at.step !== 'truth') return beside(parts.concat(el('p', 'middle lead', 'The answer is…')));
    var right = a.right;
    var who = !right.length ? 'Nobody got it right!' : right.length === a.of && a.of > 1 ? 'Everyone got it right!' :
      (right.length > 12 ? right.slice(0, 11).join(', ') + ' and ' + (right.length - 11) + ' more' : right.slice(0, -1).join(', ') + (right.length > 1 ? ' and ' : '') + right[right.length - 1]) + ' got it right';
    return beside(parts.concat(el('div', 'middle', el('p', 'card truth', a.text), el('p', 'lead', who), a.fact ? el('p', 'fact', a.fact) : null)));
  }

  function optionByKey(key) {
    return view.reveal.options.filter(function (o) { return o.key === key; })[0];
  }

  function byline(option) {
    if (option.kind === 'sample') {
      if (!view.question.setBy) return 'It was one of ours!';
      var won = option.points[view.reveal.setter];
      return 'Planted by ' + view.question.setBy + (won ? '  +' + number(won) : '');
    }
    var points = option.authors.map(function (id) { return option.points[id]; });
    return 'Written by ' + nameList(option.authors) + (points[0] ? '  +' + number(points[0]) : '');
  }

  /** Which part of the reveal to show: { step, author } or { step: 'truth' } or { step: 'intro' }. */
  function revealAt() {
    var r = view.reveal;
    var t = sync.now() - view.stageAt - r.leadMs;
    if (view.stage === 'reveal' && t < 0) return { step: 'intro' };
    var step = Math.floor(t / r.stepMs);
    if (step >= r.steps.length) return { step: 'truth', all: sync.now() >= r.endsAt };
    return { step: step, author: t - step * r.stepMs >= AUTHOR_AFTER_MS };
  }

  /** Quick quiz: every answer at once, with who chose it. */
  function quickReveal(done) {
    var truth = view.reveal.options.filter(function (o) { return o.kind === 'truth'; })[0];
    return beside([
      header(false),
      el('h2', 'faded', view.question.text),
      el('ul', 'answers roomy results', view.reveal.options.map(function (o) {
        return el('li', (o.text.length > 32 ? 'long' : '') + (!done ? '' : o === truth ? ' right' : ' wrong'), el('span', '', o.text),
          !done ? null : o.voters.length ? el('small', '', nameList(o.voters, 6)) : o === truth ? el('small', '', 'Nobody got it right!') : null);
      })),
      done && view.reveal.fact ? el('p', 'fact', view.reveal.fact) : null
    ]);
  }

  /** The wrong answers that fooled nobody, or only who wrote them if there are too many to fit. */
  function fooledNobody(quiet) {
    var full = quiet.map(function (o) { return o.text + ' (' + names(o.authors).join(', ') + ')'; }).join(',  ');
    if (full.length <= (view.question.picture ? 150 : 240)) return full;
    return quiet.map(function (o) { return names(o.authors).join(', '); }).join(', ');
  }

  function reveal() {
    var at = revealAt();
    if (isQuick()) return quickReveal(at.step === 'truth');
    var r = view.reveal;
    var parts = [header(false), el('h2', 'faded', view.question.text)];
    if (at.step === 'intro') return beside(parts.concat(el('p', 'middle lead', 'Who fell for what?')));
    if (at.step !== 'truth') {
      var lie = optionByKey(r.steps[at.step]);
      return beside(parts.concat(el('div', 'middle',
        el('p', 'card', lie.text),
        el('p', 'lead', 'fooled ' + nameList(lie.voters)),
        el('p', 'byline' + (at.author ? '' : ' unseen'), byline(lie)))));
    }
    var truth = r.options.filter(function (o) { return o.kind === 'truth'; })[0];
    var quiet = r.options.filter(function (o) { return o.kind === 'player' && !o.voters.length; });
    return beside(parts.concat(el('div', 'middle',
      el('p', 'lead', 'The truth is'),
      el('p', 'card truth' + (quiet.length > 4 && truth.text.length > 32 ? ' long' : ''), truth.text),
      el('p', 'lead', truth.voters.length ? nameList(truth.voters) + ' got it right' : 'Nobody got it right!'),
      r.fact ? el('p', 'fact', r.fact) : null,
      at.all && quiet.length ? el('p', 'quiet', 'Fooled nobody:  ' + fooledNobody(quiet)) : null)));
  }

  /** Remembers a row's scores for animateBoards. Players have an id; teams have a number. */
  function row(entry, li) {
    li.now = entry.score;
    li.was = before ? before[entry.id || 'team' + entry.team] : undefined;
    if (li.was === undefined) li.was = entry.score;
    return li;
  }

  function rememberScores() {
    before = {};
    view.players.forEach(function (p) { before[p.id] = p.score; });
    view.teams.forEach(function (t) { before['team' + t.team] = t.score; });
  }

  /** Starts each row where it was before the question, then moves it to its new place while the score counts up. */
  function animateBoards(hold, length) {
    Array.prototype.forEach.call(root.querySelectorAll('.board'), function (list) {
      var rows = Array.prototype.slice.call(list.children);
      var places = rows.map(function (li) { return li.getBoundingClientRect(); });
      var old = rows.slice().sort(function (a, b) { return b.was - a.was || rows.indexOf(a) - rows.indexOf(b); });
      rows.forEach(function (li, i) {
        var from = places[old.indexOf(li)];
        li.style.transform = 'translate(' + (from.left - places[i].left) + 'px,' + (from.top - places[i].top) + 'px)';
        li.querySelector('.score').textContent = number(li.was);
      });
      setTimeout(function () {
        rows.forEach(function (li) {
          li.style.transition = 'transform ' + length / 1000 + 's';
          li.style.transform = '';
        });
        var began = Date.now();
        var timer = setInterval(function () {
          var part = Math.min(1, (Date.now() - began) / length);
          rows.forEach(function (li) { li.querySelector('.score').textContent = number(Math.round(li.was + (li.now - li.was) * part)); });
          if (part === 1) clearInterval(timer);
        }, 40);
      }, hold);
    });
  }

  function confetti() {
    var box = document.getElementById('confetti');
    var colours = ['#ffd23f', '#ff8080', '#6cbcff', '#7ee2a8', '#c9a4ff'];
    for (var i = 0; i < 40; i++) {
      var bit = el('i');
      bit.style.left = Math.random() * 100 + '%';
      bit.style.background = colours[i % colours.length];
      bit.style.animationDelay = Math.random() * 2.5 + 's';
      bit.style.animationDuration = 3 + Math.random() * 2 + 's';
      box.appendChild(bit);
    }
    setTimeout(function () { Dom.clear(box); }, 8000);
  }

  function board() {
    var many = view.players.length > 10;
    var players = el('ol', 'board' + (many ? ' many' : ''), view.players.map(function (p) {
      return row(p, el('li', p.team ? 'team-' + p.team : '', el('span', 'rank', p.rank), el('span', 'who', p.name),
        el('span', 'score', number(p.score))));
    }));
    if (!view.settings.teams) return players;
    if (isMaster()) {
      return el('ol', 'board teams', view.teams.map(function (t) {
        return row(t, el('li', 'team-' + t.team, el('span', 'rank', t.rank), el('span', 'who', TEAMS[t.team]), el('span', 'score', number(t.score))));
      }));
    }
    return el('div', 'columns',
      el('ol', 'board teams', view.teams.map(function (t) {
        return row(t, el('li', 'team-' + t.team, el('span', 'rank', t.rank), el('span', 'who', TEAMS[t.team],
          t.multiplier > 1 ? el('small', '', ' truth × ' + t.multiplier) : null), el('span', 'score', number(t.score))));
      })),
      el('div', 'best', el('h3', '', 'Best players'), el('ol', 'board', view.players.slice(0, 6).map(function (p) {
        return row(p, el('li', 'team-' + p.team, el('span', 'who', p.name), el('span', 'score', number(p.score))));
      }))));
  }

  function scores() {
    return [header(false), el('h1', '', isMaster() ? 'Scores after round ' + view.quiz.round : 'Scores'), board()];
  }

  /** The scores are added up before the winner is announced. Timed from when this screen first shows them. */
  function finalAt() {
    if (tally.game !== view.gameNo) tally = { game: view.gameNo, until: scene ? sync.now() + TALLY_MS : 0 };
    return { step: sync.now() < tally.until ? 'tally' : 'won' };
  }

  function final(at) {
    if (at.step === 'tally') return [gameName(), el('h1', 'winner', 'Final scores'), board()];
    var top = view.settings.teams ? view.teams : view.players;
    var winners = top.filter(function (x) { return x.rank === 1; }).map(function (x) {
      return view.settings.teams ? TEAMS[x.team] : x.name;
    });
    var none = !top.length || !top[0].score;
    var text = none ? 'Game over' : winners.join(' and ') + (winners.length > 1 ? ' draw!' : view.settings.teams ? ' team wins!' : ' wins!');
    return [gameName(), el('h1', 'winner', text), board(), el('p', 'foot dim', 'The host can start another game from their phone')];
  }

  var STAGES = { lobby: lobby, write: write, vote: vote, reveal: reveal, scores: scores, final: final, quiz: quiz, check: check, answers: answers };

  /* ---------- Drawing ---------- */

  function sound(name) { if (view.settings.sound) Sounds.play(name); }

  function phrase(group) { if (view.settings.phrases) Phrases.play(group); }

  /** What to say as a question is asked. */
  function introduction() { return isLast() ? 'last' : view.roundNo === 1 ? 'first' : 'next'; }

  /** Sounds, phrases and movement when something new comes on screen. Not when the page has only been reloaded. */
  function onScene(at, reloaded) {
    var stage = view.stage;
    var asks = stage === 'write' || (stage === 'quiz' && !!view.question) || (stage === 'vote' && isQuick());
    if (stage === 'write' || stage === 'vote' || stage === 'quiz' || stage === 'check') rememberScores();
    if (reloaded) return;
    if (stage === 'scores') animateBoards(900, 900);
    if (at.step === 'tally') animateBoards(900, 2200);
    if (at.step === 'won' && view.players.length && view.players[0].score) confetti();

    if (stage === 'quiz' || stage === 'check') {
      if (at.step === 'ask') sound('question');
      else if (!view.question || at.step === 'closing') sound('vote');
    } else if (stage === 'answers') {
      if (at.step === 'truth') sound('truth');
    } else if (stage === 'write' || stage === 'vote') {
      if (at.step === 'ask' || askedScene !== view.gameNo + ' ' + view.roundNo + ' ' + stage) {
        askedScene = view.gameNo + ' ' + view.roundNo + ' ' + stage;
        sound(asks ? 'question' : 'vote');
        phrase(asks ? introduction() : 'vote');
      }
      if (at.step === 'go') {
        if (asks && stage === 'vote') sound('vote');
        // Not over the top of a voice that is reading.
        if (asks && view.settings.read === 'off') phrase(stage === 'write' ? 'write' : 'choose');
      }
    } else if (stage === 'reveal') {
      if (at.step === 'intro') phrase(isQuick() ? 'answer' : 'reveal');
      else sound(at.step === 'truth' ? 'truth' : 'lie');
    } else if (stage === 'scores' || at.step === 'tally') {
      sound('scores');
      phrase('scores');
    } else if (stage === 'final') {
      sound('winner');
      setTimeout(function () { if (view.stage === 'final') phrase('end'); }, 3200);
    }
  }

  /** Tries the voice as soon as the host chooses the TV, so that a problem shows before the game. */
  function tryVoice(old) {
    if (!old || view.stage !== 'lobby' || view.settings.read === old.settings.read) return;
    voiceProblem = '';
    if (view.settings.read !== 'tv') return;
    Voice.say(['I will read the questions aloud.'], function (reason) {
      voiceProblem = reason === 'not-allowed' ? 'Click this screen once so that it can read aloud'
        : 'This screen can\'t read aloud. The host can choose their phone instead';
    });
  }

  /** Redraws only when something visible has changed. */
  function draw() {
    if (!view) return;
    var isNew = false;
    var at = view.stage === 'quiz' && view.quiz.closing ? { step: 'closing' } : view.stage === 'reveal' ? revealAt() : view.stage === 'write' || view.stage === 'vote' || (view.stage === 'quiz' && view.question) ? askingAt()
      : view.stage === 'answers' ? { step: sync.now() < view.revealAt ? 'intro' : 'truth' }
      : view.stage === 'final' ? finalAt() : { step: '' };
    var looks = JSON.stringify([view, at, voiceProblem], function (k, v) {
      return k === 'now' || k === 'version' ? undefined : v;
    });
    if (looks !== drawn) {
      drawn = looks;
      clockNode = null;
      var last = scene;
      scene = [view.gameNo, view.roundNo, view.stage, at.step].join(' ');
      isNew = scene !== last;
      // The rest of a screen whose question is already showing. The question must not move or fade again.
      var more = isNew && at.step === 'go' && last === [view.gameNo, view.roundNo, view.stage, 'ask'].join(' ');
      if (isNew) seen = {};
      var known = Object.keys(seen).length;
      var naming = !isNew && at.author && named !== scene;
      if (naming) named = scene;
      typing = null;
      Dom.clear(root);
      root.className = 'screen stage-' + view.stage + (more ? ' more' : isNew ? ' enter' : naming ? ' named' : '');
      brand.className = 'brand at-' + view.stage;
      full.className = 'at-' + view.stage;
      Dom.add(root, STAGES[view.stage](at));
      if (isNew) onScene(at, !last);
      else if (naming) sound('author');
      else if (view.stage === 'lobby' && Object.keys(seen).length > known) sound('join');
    }
    Voice.follow(view, sync.now());
    Clip.follow(view, sync.now());
    if (view.settings.phrases) Phrases.load();
    if (view.settings.music) Music.load();
    var music = false;
    var needed = view.stage === 'lobby' ? view.settings.sound || view.settings.music || view.settings.phrases : view.question && view.question.sound;
    soundButton.hidden = !(needed && Sounds.blocked());
    if (clockNode) {
      var warn = view.settings.warnSecs;
      var left = view.deadline ? Math.max(0, Math.ceil((view.deadline - sync.now()) / 1000)) : null;
      var waiting = !view.paused && sync.now() < view.startAt;
      clockNode.textContent = view.paused ? 'Paused' : waiting ? (view.speech || view.settings.read === 'phone' || Clip.playing() ? 'Listen' : '') : left === null ? '' : left;
      if (!view.paused && !waiting && left && left < warn && left !== lastTick) sound('tick');
      // A countdown that starts this short has its own sound.
      if (!view.paused && !waiting && !isNew && left === warn && left !== lastTick) { sound('warning'); phrase('hurry'); }
      lastTick = left;
      music = view.settings.music && !isMaster() && !view.paused && !waiting && (left === null || left > warn) && !Clip.playing();
      clockNode.className = 'clock' + (view.stage === 'quiz' && view.quiz.closing ? ' final' : '') + (view.paused ? ' paused' : '') + (left !== null && left <= warn && !view.paused && !waiting ? ' hurry' : '');
    }
    Music.want(music); // it stops for the ding-ding
  }

  function message(text) {
    drawn = '';
    brand.className = 'brand';
    Dom.clear(root).appendChild(el('p', 'middle lead', text));
  }

  function run(code) {
    var trouble = document.getElementById('trouble');
    sync = RoomSync.start({
      code: code,
      load: function () { return QuizApi.call('tv', { code: code }); },
      pollMs: function () { return 2000; },
      onView: function (v) {
        var old = view;
        view = v;
        trouble.hidden = true;
        tryVoice(old);
        draw();
        Brand.greet('tv', v.code + ' ' + v.gameNo);
      },
      onError: function (e) {
        if (e.code === 'NO_ROOM') { sync.stop(); newRoom(); }
        else trouble.hidden = false;
      }
    });
    setInterval(draw, 200);
    setInterval(function () { type(); }, 50);
  }

  function newRoom() {
    message('Opening a room…');
    QuizApi.call('createRoom').then(function (room) {
      // A full load keeps things simple, and the address then holds the room code.
      location.replace(location.pathname + '?room=' + room.code);
    }, function (e) {
      message(e.message);
      setTimeout(newRoom, 5000);
    });
  }

  function keepAwake() {
    if (navigator.wakeLock && !document.hidden) navigator.wakeLock.request('screen').catch(function () {});
  }

  resize();
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', keepAwake);
  keepAwake();

  var full = document.getElementById('full');
  var page = document.documentElement;
  var goFull = page.requestFullscreen || page.webkitRequestFullscreen;
  function isFull() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
  function showFull() { full.hidden = !goFull || isFull(); }
  full.onclick = function () { goFull.call(page); };
  document.addEventListener('fullscreenchange', showFull);
  document.addEventListener('webkitfullscreenchange', showFull);
  showFull();

  var room = Dom.param('room').toUpperCase();
  if (/^[A-Z]{4}$/.test(room)) run(room);
  else newRoom();
})();
