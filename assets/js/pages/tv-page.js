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

  function host() { return view.players.filter(function (p) { return p.isHost; })[0]; }

  function isLast() { return view.roundNo >= view.settings.questions; }

  function header(withClock) {
    clockNode = withClock ? el('span', 'clock') : null;
    return el('div', 'bar',
      el('span', '', 'Question ' + view.roundNo + ' of ' + view.settings.questions +
        (view.question && view.question.setBy ? ', set by ' + view.question.setBy : '')),
      isLast() && view.settings.doubleFinal ? el('span', 'double', 'Double points') : null,
      host() ? null : el('span', 'double', 'Needs a host'),
      el('span', 'room', 'Room ' + view.code),
      clockNode);
  }

  /* ---------- Stages ---------- */

  function rules() {
    var s = view.settings;
    var parts = [isQuick() ? 'Quick quiz' : 'Bluff', Dom.plural(s.questions, 'question')];
    if (view.family && s.source === 'family') parts.push(view.family.name + ' questions');
    parts.push(s.teams ? s.teams + ' teams' : 'everyone for themselves');
    parts.push(number(s.truthPoints) + (isQuick() ? ' for a correct answer' : ' for the truth'));
    if (!isQuick()) parts.push((s.scaleFooling && view.players.length > 8 ? 'up to ' : '') + number(s.foolPoints) + ' for each person you fool');
    return parts.join('  ·  ');
  }

  function lobby() {
    var byJoin = view.players;
    var people;
    if (view.settings.teams) {
      people = el('div', 'team-columns');
      for (var t = 1; t <= view.settings.teams; t++) {
        var members = byJoin.filter(function (p) { return p.team === t; });
        people.appendChild(el('div', 'team-box team-' + t, el('h3', '', TEAMS[t] + ' ', el('small', '', members.length)),
          members.map(function (p) { return el('p', '', p.name); })));
      }
    } else {
      people = el('div', 'chips', byJoin.map(function (p) { return chip(p); }));
    }
    var leader = host();
    return [
      el('div', 'columns',
        el('div', 'join',
          qrCode(folder() + 'play.html?room=' + view.code),
          el('p', '', 'Scan to join, or go to'),
          el('p', 'address', folder().replace(/^https?:\/\//, '').replace(/\/$/, '')),
          el('p', 'code', view.code)),
        el('div', 'people',
          el('div', 'brand-space'), // the heading sits here, outside the parts that are redrawn
          el('p', 'lead', view.players.length ? Dom.plural(view.players.length, 'player') + ' in' : 'Waiting for the first player'),
          people)),
      el('p', 'foot', rules()),
      el('p', 'foot dim', voiceProblem || (leader ? leader.name + ' starts the game' : 'Waiting for someone with a host account to run the game'))
    ];
  }

  function write() {
    var done = view.progress.done;
    return [
      header(true),
      el('div', 'middle',
        el('h2', 'question', view.question.text),
        el('p', 'lead', 'Make up an answer that sounds true')),
      el('div', 'chips small', view.players.filter(function (p) { return p.id !== view.sittingOut; }).map(function (p) {
        return chip(p, done.indexOf(p.id) >= 0 ? ' done' : ' waiting');
      }))
    ];
  }

  function vote() {
    return [
      header(true),
      el('h2', view.question.text.length > 80 ? 'lengthy' : '', view.question.text),
      el('ul', 'answers' + (view.options.length > 6 ? '' : ' roomy'), view.options.map(function (o) {
        return el('li', o.text.length > 32 ? 'long' : '', o.text);
      })),
      el('p', 'progress', (isQuick() ? '' : 'Which one is true?  ') + view.progress.done.length + ' of ' + view.progress.expected + (isQuick() ? ' have answered' : ' have voted'))
    ];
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
    return [
      header(false),
      el('h2', 'faded', view.question.text),
      el('ul', 'answers roomy results', view.reveal.options.map(function (o) {
        return el('li', (o.text.length > 32 ? 'long' : '') + (!done ? '' : o === truth ? ' right' : ' wrong'), el('span', '', o.text),
          !done ? null : o.voters.length ? el('small', '', nameList(o.voters, 6)) : o === truth ? el('small', '', 'Nobody got it right!') : null);
      })),
      done && view.reveal.fact ? el('p', 'fact', view.reveal.fact) : null
    ];
  }

  function reveal() {
    var at = revealAt();
    if (isQuick()) return quickReveal(at.step === 'truth');
    var r = view.reveal;
    var parts = [header(false), el('h2', 'faded', view.question.text)];
    if (at.step === 'intro') return parts.concat(el('p', 'middle lead', 'Who fell for what?'));
    if (at.step !== 'truth') {
      var lie = optionByKey(r.steps[at.step]);
      return parts.concat(el('div', 'middle',
        el('p', 'card', lie.text),
        el('p', 'lead', 'fooled ' + nameList(lie.voters)),
        el('p', 'byline' + (at.author ? '' : ' unseen'), byline(lie))));
    }
    var truth = r.options.filter(function (o) { return o.kind === 'truth'; })[0];
    var quiet = r.options.filter(function (o) { return o.kind === 'player' && !o.voters.length; });
    return parts.concat(el('div', 'middle',
      el('p', 'lead', 'The truth is'),
      el('p', 'card truth', truth.text),
      el('p', 'lead', truth.voters.length ? nameList(truth.voters) + ' got it right' : 'Nobody got it right!'),
      r.fact ? el('p', 'fact', r.fact) : null,
      at.all && quiet.length ? el('p', 'quiet', 'Fooled nobody:  ' + quiet.map(function (o) {
        return o.text + ' (' + names(o.authors).join(', ') + ')';
      }).join(',  ')) : null));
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
  function animateBoards() {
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
          li.style.transition = 'transform 0.9s';
          li.style.transform = '';
        });
        var began = Date.now();
        var timer = setInterval(function () {
          var part = Math.min(1, (Date.now() - began) / 900);
          rows.forEach(function (li) { li.querySelector('.score').textContent = number(Math.round(li.was + (li.now - li.was) * part)); });
          if (part === 1) clearInterval(timer);
        }, 40);
      }, 900);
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
    return [header(false), el('h1', '', 'Scores'), board()];
  }

  function final() {
    var top = view.settings.teams ? view.teams : view.players;
    var winners = top.filter(function (x) { return x.rank === 1; }).map(function (x) {
      return view.settings.teams ? TEAMS[x.team] : x.name;
    });
    var none = !top.length || !top[0].score;
    var text = none ? 'Game over' : winners.join(' and ') + (winners.length > 1 ? ' draw!' : view.settings.teams ? ' team wins!' : ' wins!');
    return [el('h1', 'winner', text), board(), el('p', 'foot dim', 'The host can start another game from their phone')];
  }

  var STAGES = { lobby: lobby, write: write, vote: vote, reveal: reveal, scores: scores, final: final };

  /* ---------- Drawing ---------- */

  function sound(name) { if (view.settings.sound) Sounds.play(name); }

  /** Sounds, movement and reading aloud when something new comes on screen. Not when the page has only been reloaded. */
  function onScene(at, reloaded) {
    var stage = view.stage;
    Voice.stop();
    if (stage === 'write' || stage === 'vote') {
      rememberScores();
      if (view.speech && !view.paused && sync.now() - view.stageAt < 6000) {
        setTimeout(function (was) { if (scene === was && !view.paused) Voice.say(view.speech, function () {}); }, 800, scene);
      }
    }
    if (reloaded) return;
    if (stage === 'scores' || stage === 'final') animateBoards();
    if (stage === 'final' && view.players.length && view.players[0].score) confetti();
    if (stage === 'reveal') {
      if (at.step === 'truth') sound('truth');
      else if (at.step !== 'intro') sound('lie');
    } else if (stage !== 'lobby') {
      sound({ write: 'question', vote: 'vote', scores: 'scores', final: 'winner' }[stage]);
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
    var at = view.stage === 'reveal' ? revealAt() : { step: '' };
    var looks = JSON.stringify([view, at, voiceProblem], function (k, v) {
      return k === 'now' || k === 'version' ? undefined : v;
    });
    if (looks !== drawn) {
      drawn = looks;
      clockNode = null;
      var last = scene;
      scene = [view.gameNo, view.roundNo, view.stage, at.step].join(' ');
      var isNew = scene !== last;
      if (isNew) seen = {};
      var known = Object.keys(seen).length;
      var naming = !isNew && at.author && named !== scene;
      if (naming) named = scene;
      Dom.clear(root);
      root.className = 'screen stage-' + view.stage + (isNew ? ' enter' : naming ? ' named' : '');
      brand.className = 'brand at-' + view.stage;
      STAGES[view.stage]().forEach(function (node) { if (node) root.appendChild(node); });
      if (isNew) onScene(at, !last);
      else if (naming) sound('author');
      else if (view.stage === 'lobby' && Object.keys(seen).length > known) sound('join');
    }
    if (view.paused) Voice.stop();
    soundButton.hidden = !(view.stage === 'lobby' && view.settings.sound && Sounds.blocked());
    if (clockNode) {
      var left = view.deadline ? Math.max(0, Math.ceil((view.deadline - sync.now()) / 1000)) : null;
      var listening = !view.paused && sync.now() < view.listenUntil;
      clockNode.textContent = view.paused ? 'Paused' : listening ? 'Listen' : left === null ? '' : left;
      if (!view.paused && !listening && left && left <= 5 && left !== lastTick) sound('tick');
      lastTick = left;
      clockNode.className = 'clock' + (left !== null && left <= 10 && !view.paused && !listening ? ' hurry' : '');
    }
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
