/** A player's phone, including the host's controls. */
(function () {
  'use strict';

  var el = Dom.el;
  var button = Dom.button;
  var number = Dom.number;
  var root = document.getElementById('app');
  var code = Dom.param('room').toUpperCase();
  var saved = Dom.store('player_' + code);
  var sync = null;
  var view = null;
  var stageKey = '';
  var sections = {};
  var draft = '';
  var waiting = false;   // for the TV to ask the question
  var chosen = null;     // the vote being sent
  var moreOpen = false;
  var menuOpen = false;
  var boardOpen = { scores: true, other: false }; // the quizmaster's leaderboard
  var familyOpen = false;
  var claimed = '';      // the family this phone has already been matched to
  var sheet = null;      // QuizMaster mode: this player's answers to the round
  var panel = null;      // QuizMaster mode: what the quizmaster sees
  var hostLine = null;   // on the join form: whether this phone can host
  var backLine = null;   // and for those who can, the way back to the main page

  /* ---------- Talking to the server ---------- */

  function api(action, body) {
    var full = { code: code, token: saved && saved.token };
    Object.keys(body || {}).forEach(function (k) { full[k] = body[k]; });
    return QuizApi.call(action, full);
  }

  /** Does something for the player: disables the button, shows progress and any error beside it. */
  function act(anchor, action, body) {
    if (anchor) anchor.disabled = true;
    return WorkingIndicator.withWorking(api(action, body), 'One moment…').then(function (next) {
      if (anchor) anchor.disabled = false;
      sync.accept(next);
      return next;
    }, function (e) {
      if (anchor) anchor.disabled = false;
      if (e.code === 'NOT_IN_GAME') return gone(e);
      if (e.code === 'NOT_CONNECTED') Account.forget();
      BriefMessage.show(e.message, anchor && document.body.contains(anchor) ? anchor : null, { durationMs: 2200, multiline: true });
      sync.refresh();
      return null;
    });
  }

  function here() { return { stage: view.stage, roundNo: view.roundNo }; }

  function ask(message, label, danger) {
    return ConfirmDialog.show({ message: message, confirmLabel: label, danger: !!danger });
  }

  /* ---------- Joining ---------- */

  function page() {
    stageKey = '';
    hostLine = null;
    sections = {};
    var main = Dom.clear(root);
    for (var i = 0; i < arguments.length; i++) if (arguments[i]) main.appendChild(arguments[i]);
  }

  function noRoom() {
    var home = el('a', 'button', 'Enter another code');
    home.href = 'index.html';
    page(el('h1', '', 'Room not found'), el('p', '', code ? 'Room ' + code + ' doesn\'t exist. It may have been closed.' : 'You need a room code to join.'), home);
  }

  function gone(e) {
    if (sync) sync.stop();
    sync = null;
    view = null;
    saved = null;
    Dom.store('player_' + code, null);
    if (e && e.code === 'NO_ROOM') noRoom();
    else joinForm(e && e.message);
  }

  function joinForm(note) {
    var input = el('input');
    input.id = 'name';
    input.maxLength = 16;
    input.autocomplete = 'off';
    input.value = Dom.store('last_name') || '';
    var label = el('label', '', 'Your name');
    label.htmlFor = 'name';
    var go = el('button', '', 'Join');
    var form = el('form', '', label, input, go);
    form.onsubmit = function (event) {
      event.preventDefault();
      join(input.value.trim(), false, go);
    };
    backLine = el('div');
    page(backLine, el('h1', '', 'Join the game'), el('p', '', note || 'Joining room ' + code), form);
    hostLine = root.appendChild(el('div'));
    drawHostLine();
    if (!input.value) input.focus();
  }

  function mainPage() { location.href = 'index.html'; }

  function drawHostLine() {
    var me = Account.get();
    Dom.add(Dom.clear(backLine), [me ? button('← Back to main page', 'link back', mainPage) : null]);
    Dom.clear(hostLine).appendChild(me ? el('p', 'hint', 'Connected as ' + me.nickname + ', so you can run the game.')
      : button('Running the game? Connect', 'link', function () { Account.connect(); }));
  }

  function join(name, reclaim, go) {
    if (!name) return BriefMessage.show('Type your name first', go, { durationMs: 1800 });
    go.disabled = true;
    WorkingIndicator.withWorking(QuizApi.call('join', { code: code, name: name, reclaim: reclaim, session: Account.token() }), 'Joining…').then(function (me) {
      saved = { token: me.token, id: me.playerId };
      Dom.store('player_' + code, saved);
      Dom.store('last_name', name);
      run();
    }, function (e) {
      go.disabled = false;
      if (e.code === 'NO_ROOM') return noRoom();
      if (e.code !== 'NAME_TAKEN') return BriefMessage.show(e.message, go, { durationMs: 2200, multiline: true });
      ask(e.message + '. Is that you, coming back?', 'Yes, that\'s me').then(function (yes) {
        if (yes) join(name, true, go);
      });
    });
  }

  /* ---------- Drawing ---------- */

  /**
   * Each part of the page is rebuilt only when its own data changes, so that a
   * half-typed answer or an open menu survives other people's activity.
   */
  function section(name, data, build) {
    var looks = JSON.stringify(data);
    var part = sections[name];
    if (!part) {
      part = sections[name] = { node: el('section', name) };
      root.appendChild(part.node);
    }
    if (part.looks === looks) return;
    part.looks = looks;
    Dom.clear(part.node);
    Dom.add(part.node, [build()]);
  }

  function isQuick() { return view.settings.mode === 'quick'; }

  function isMaster() { return view.settings.mode === 'master'; }

  /** This player set the question, so they take no part in it. */
  function sittingOut() { return view.sittingOut === view.me.id; }

  /** The TV is still asking the question, about to show the answers, or adding up the final scores. Phones wait, so that everyone looks up. */
  function tvFirst() {
    return sync.now() < (view.stage === 'write' ? view.startAt : view.stage === 'vote' ? view.answersAt : view.stage === 'final' ? view.winnerAt : 0);
  }

  function lookUp() { section('look', 0, function () { return el('p', 'watch', view.question && view.question.sound ? 'Watch and listen to the TV' : 'Watch the TV'); }); }

  function revealed() { return view.stage !== 'reveal' || sync.now() >= view.reveal.endsAt; }

  function onView(next) {
    view = next;
    waiting = tvFirst();
    // A quizmaster's round stays on one page, so that moving to the next question doesn't disturb anyone's typing.
    var key = isMaster() && view.quiz ? [view.gameNo, view.quiz.round, view.stage, view.me.isHost, view.me.out, tvFirst()].join()
      : [view.gameNo, view.roundNo, view.stage, tvFirst()].join();
    if (key !== stageKey) {
      stageKey = key;
      sections = {};
      sheet = panel = null;
      draft = '';
      chosen = null;
      Dom.clear(root);
      ConfirmDialog.close();
      window.scrollTo(0, 0);
      if (!tvFirst() && view.stage === (isQuick() ? 'vote' : 'write') && navigator.vibrate) { try { navigator.vibrate(80); } catch (e) {} }
    }
    draw();
    Voice.follow(view, sync.now());
    keepAwake();
    claimOwn();
    Brand.greet('play', view.code + ' ' + view.gameNo);
  }

  function draw() {
    if (!view) return;
    var shown = revealed();
    section('game-name', view.settings.title, function () { return view.settings.title || null; });
    var score = view.me.score - (shown || !view.me.gain ? 0 : view.me.gain.truth + view.me.gain.fool);
    section('top', [view.me.name, view.me.team, view.me.out, score, view.stage === 'lobby'], function () {
      return [el('span', view.me.team ? 'chip team-' + view.me.team : 'chip', view.me.name),
        el('span', 'score', view.stage === 'lobby' ? 'Room ' + code : view.me.out ? 'Quizmaster' : isMaster() ? 'Total ' + number(score) : number(score))];
    });
    if (view.stage === 'write' || view.stage === 'vote') section('clock', 0, function () { return el('p', 'clock'); });
    if (view.stage === 'quiz') section('clock', [view.me.isHost, view.paused, !!view.deadline, view.quiz.closing], quizClock);
    STAGES[view.stage](shown);
    section('controls', [view.me.isHost, view.me.out, view.paused, shown, canReplay(), view.players.map(function (p) { return [p.id, p.name, p.isHost]; }), view.settings.writeSecs, view.settings.voteSecs, view.settings.quickSecs, view.settings.quizSecs, view.settings.warnSecs, view.settings.reports, view.settings.sound, view.settings.music, view.settings.phrases, view.settings.teleprinter, view.settings.read,
      view.family && view.family.setters, view.me.setterId, Account.get() && Account.get().nickname], controls);
    tick();
  }

  /** The time left for a QuizMaster question. The quizmaster's stays in view, with a button to pause it. */
  function quizClock() {
    var timed = view.paused || view.deadline;
    if (view.quiz.closing && !view.paused && !view.me.isHost && navigator.vibrate) { try { navigator.vibrate(200); } catch (e) {} }
    return [el('p', 'clock'), view.me.isHost && timed ? button(view.paused ? 'Carry on' : 'Pause', view.paused ? '' : 'quiet', function (b) {
      act(b, view.paused ? 'resume' : 'pause');
    }) : null];
  }

  /** For the quizmaster, what the time left leads to. */
  function countdown(left) {
    if (view.paused) return 'Paused';
    if (left === null) return '';
    if (view.quiz.closing) return left ? 'Answers lock in ' + left + ' s' : 'Locking the answers…';
    if (sync.now() < view.startAt) return view.me.isHost ? 'The TV is asking the question' : '';
    if (!view.me.isHost) return left + ' s';
    return view.quiz.shown < view.quiz.count ? 'Next question in ' + left + ' s' : left + ' s left for the last question';
  }

  function tick() {
    var part = sections.clock;
    if (!view || !part) return;
    var left = view.deadline ? Math.max(0, Math.ceil((view.deadline - sync.now()) / 1000)) : null;
    var early = !view.paused && sync.now() < view.startAt;
    if (view.stage === 'quiz') part.node.firstChild.textContent = countdown(left);
    else part.node.firstChild.textContent = view.paused ? 'Paused' : early ? '' : left === null ? '' : left + ' s';
    part.node.className = 'clock' + (part.node.children.length > 1 ? ' master' : '') + (view.stage === 'quiz' && view.quiz.closing ? ' closing' : '') + (left !== null && left <= view.settings.warnSecs && !early ? ' hurry' : '');
    // Send a half-finished answer rather than lose it.
    if (view.stage === 'write' && left === 0 && !view.me.answer && !sittingOut() && draft.trim() && !tick.sent) {
      tick.sent = true;
      api('submit', { stage: 'write', roundNo: view.roundNo, text: draft }).then(sync.accept, function () {});
    }
    if (left !== 0) tick.sent = false;
  }

  /* ---------- Stages ---------- */

  function lobby() {
    var s = view.settings;
    section('people', [view.players, s.teams, view.me.out], function () {
      var role = view.me.out ? el('p', '', 'You are the quizmaster, so you don\'t play.') : null;
      if (!s.teams) {
        return [role, el('h2', '', Dom.plural(view.players.length, 'player')),
          el('div', 'chips', view.players.map(function (p) { return el('span', 'chip', p.name); }))];
      }
      var teams = [];
      for (var t = 1; t <= s.teams; t++) (function (n) {
        var members = view.players.filter(function (p) { return p.team === n; });
        var b = button('', 'team-pick team-' + n + (view.me.team === n ? ' mine' : ''), function (x) { act(x, 'team', { team: n }); });
        b.disabled = !!view.me.out;
        b.appendChild(el('strong', '', TEAMS[n]));
        b.appendChild(el('span', '', members.map(function (p) { return p.name; }).join(', ') || 'Nobody yet'));
        teams.push(b);
      })(t);
      return [role, el('h2', '', view.me.out ? 'Teams' : 'Choose your team'), teams, warnTeams(),
        view.me.isHost ? button('Shuffle teams', 'quiet', function (b) { act(b, 'shuffle'); }) : null];
    });
    // Always there, even if empty, so that it keeps its place when a family code is added.
    section('setter', [view.family, view.me.setterId, s.teams], function () {
      return view.family && view.family.setters.length && !view.me.out ? setterChoice('Did you send in questions?') : null;
    });
    if (view.me.isHost) {
      section('naming', s.title, nameForm);
      section('family', [view.family, s.source, s.mode], familyForm);
      section('settings', [s, view.categories, view.family && view.family.name], settingsForm);
      section('even', [view.evenCounts, s.questions], function () {
        var counts = view.evenCounts || [];
        if (!counts.length || counts.indexOf(s.questions) >= 0) return null;
        return el('p', 'hint', 'With this many players, everyone\'s answers are shown equally often with ' + counts.slice(0, 4).join(', ') + ' questions.');
      });
      section('start', 0, function () { return button('Start the game', 'big', function (b) { act(b, 'start'); }); });
    } else {
      var leader = hostPlayer();
      section('wait', leader && leader.name, function () { return leader ? el('p', 'hint', 'Waiting for ' + leader.name + ' to start.') : null; });
    }
  }

  /** The host's name for this game. Saved on leaving the box, or with the keyboard's Enter key. */
  function nameForm() {
    var input = el('input');
    input.id = 'title';
    input.maxLength = 30;
    input.autocomplete = 'off';
    input.value = view.settings.title || '';
    input.onchange = function () { change(input, 'title', input.value); };
    var label = el('label', '', 'Name this game (optional)');
    label.htmlFor = 'title';
    var form = el('form', '', label, input, el('p', 'hint', 'Shown on the TV and on everyone\'s phones.'));
    form.onsubmit = function (event) {
      event.preventDefault();
      input.blur();
    };
    return form;
  }

  /* ---------- Family questions ---------- */

  /** Which of the family's questions are this player's, so that they sit those out. */
  function setterChoice(label) {
    var select = el('select', '', el('option', '', 'No'), view.family.setters.map(function (s) {
      var o = el('option', '', s.name + (s.takenBy ? ' (taken)' : ''));
      o.value = s.id;
      o.disabled = !!s.takenBy;
      o.selected = s.id === view.me.setterId;
      return o;
    }));
    select.options[0].value = '';
    select.onchange = function () { act(select, 'claim', { setterId: select.value }); };
    return [el('label', 'row', el('span', '', label), select),
      view.me.setterId ? el('p', 'hint', 'You sit out your own questions, but score when your wrong answers fool people.' +
        (view.settings.teams ? '' : ' You always get at least the average of everyone else\'s scores.')) : null];
  }

  /** If questions were sent in from this phone, no need to ask. */
  function claimOwn() {
    if (!view.family || view.me.out || view.me.setterId || view.stage !== 'lobby' || claimed === view.family.id) return;
    var id = (Dom.store('setters') || {})[view.family.id];
    if (!view.family.setters.some(function (s) { return s.id === id && !s.takenBy; })) return;
    claimed = view.family.id;
    act(null, 'claim', { setterId: id });
  }

  function familyForm() {
    var f = view.family;
    if (f) {
      return [el('h2', '', f.name + ' questions'),
        el('p', 'hint', f.left ? Dom.plural(f.left, 'question') + ' not played yet. The library fills in when they run out.' : 'You have played them all, so new ones are needed.'),
        isMaster() ? el('p', 'hint', 'To use them, choose them for a round below.') : choice('source', 'Questions to use', [['family', 'Ours first'], ['library', 'Library only']]),
        button('Stop using this family code', 'link', function (b) {
          Dom.store('family_code', null);
          act(b, 'family', { familyCode: '' });
        })];
    }
    var input = el('input', 'code');
    input.id = 'family-code';
    input.maxLength = 6;
    input.autocomplete = 'off';
    input.value = Dom.store('family_code') || '';
    var label = el('label', '', 'Family code');
    label.htmlFor = 'family-code';
    var use = el('button', 'quiet', 'Use these questions');
    var form = el('form', '', label, input, use);
    form.onsubmit = function (event) {
      event.preventDefault();
      var typed = input.value.trim();
      if (!typed) return BriefMessage.show('Type the code first', use, { durationMs: 1800 });
      act(use, 'family', { familyCode: typed }).then(function (next) {
        if (next && next.family) Dom.store('family_code', typed.toUpperCase());
      });
    };
    var box = el('details', '', el('summary', '', 'Use your family\'s own questions'), form);
    box.open = familyOpen;
    box.ontoggle = function () { familyOpen = box.open; };
    return box;
  }

  function warnTeams() {
    var sizes = [];
    for (var t = 1; t <= view.settings.teams; t++) sizes.push(view.players.filter(function (p) { return p.team === t; }).length);
    var small = Math.min.apply(null, sizes);
    var large = Math.max.apply(null, sizes);
    if (isMaster() || !view.settings.scaleTeams || !small || small * 2 >= large) return null;
    return el('p', 'hint', 'One team is less than half the size of another, so its scores will be multiplied a lot. More even teams are fairer.');
  }

  function range(from, to) {
    var out = [];
    for (var i = from; i <= to; i++) out.push([i, String(i)]);
    return out;
  }

  var SECS = function (list) {
    return list.map(function (n) { return [n, n ? n + ' seconds' : 'No limit']; });
  };
  var POINTS = function (list) { return list.map(function (n) { return [n, number(n)]; }); };

  function choice(key, label, options) {
    var select = el('select', '', options.map(function (o) {
      var node = el('option', '', o[1]);
      node.value = o[0];
      node.selected = o[0] === view.settings[key];
      return node;
    }));
    select.onchange = function () { change(select, key, options[select.selectedIndex][0]); };
    return el('label', 'row', el('span', '', label), select);
  }

  function toggle(key, label) {
    var box = el('input');
    box.type = 'checkbox';
    box.checked = view.settings[key];
    box.onchange = function () { change(box, key, box.checked); };
    return el('label', 'row', el('span', '', label), box);
  }

  /** Can change at any time, because they don't affect scoring. */
  function comforts() {
    var read = choice('read', 'Read questions aloud', [['off', 'No'], ['tv', 'On the TV'], ['phone', 'On my phone']]);
    var select = read.querySelector('select');
    var save = select.onchange;
    select.onchange = function () {
      if (select.value === 'phone') {
        // Spoken straight away: it shows whether it works, and some phones speak only after a tap.
        Voice.say(['I will read the questions aloud.'], function () {
          BriefMessage.show('This phone can\'t read aloud. Check its volume and settings', null, { durationMs: 3500, multiline: true });
        });
      } else Voice.stop();
      save();
    };
    var voices = view.voices || {};
    return [toggle('teleprinter', 'Type out the questions on the TV'), toggle('sound', 'Sounds on the TV'),
      voices.music && !isMaster() ? toggle('music', 'Background music on the TV') : null,
      voices.phrases ? toggle('phrases', 'Spoken phrases on the TV') : null, voices.reading ? read : null].filter(Boolean);
  }

  /** A phone that goes to sleep stops reading. */
  function keepAwake() {
    if (view && view.speech && navigator.wakeLock && !document.hidden) navigator.wakeLock.request('screen').catch(function () {});
  }

  function reportsToggle() { return toggle('reports', 'Players can report a problem with a question'); }

  function change(node, key, value) {
    var settings = {};
    settings[key] = value;
    act(node, 'settings', { settings: settings }).then(function (next) {
      if (next) Dom.store('settings', next.settings);
    });
  }

  function timings() {
    if (isQuick()) return [choice('quickSecs', 'Time to answer', SECS([20, 30, 45, 60, 0])), warning()];
    return [choice('writeSecs', 'Time to write', SECS([30, 45, 60, 90, 0])), choice('voteSecs', 'Time to vote', SECS([20, 30, 45, 60, 0])), warning()];
  }

  function warning() { return choice('warnSecs', 'Warning before time runs out', SECS([5, 10, 15])); }

  function quizTime() { return choice('quizSecs', 'Time for each question', SECS([20, 30, 45, 60, 90, 120, 0])); }

  function categories() {
    var picked = view.settings.categories;
    return el('fieldset', '', el('legend', '', 'Question categories'), view.categories.map(function (c) {
      var box = el('input');
      box.type = 'checkbox';
      box.checked = !picked.length || picked.indexOf(c.name) >= 0;
      box.onchange = function () {
        var names = view.categories.map(function (x) { return x.name; });
        var next = names.filter(function (n) {
          return n === c.name ? box.checked : !picked.length || picked.indexOf(n) >= 0;
        });
        if (!next.length) {
          box.checked = true;
          return BriefMessage.show('Keep at least one', box, { durationMs: 1800 });
        }
        change(box, 'categories', next.length === names.length ? [] : next);
      };
      return el('label', 'row', el('span', '', c.name + ' (' + c.count + ')'), box);
    }));
  }

  /** Where one round's questions come from, in QuizMaster mode. */
  function roundCategory(round, label) {
    var list = view.settings.roundCategories || [];
    var options = [['', 'Mixed']].concat(view.family ? [['*family', view.family.name + ' family questions']] : [],
      (view.categories || []).map(function (c) { return [c.name, c.name + ' (' + c.count + ')']; }));
    var select = el('select', '', options.map(function (o) {
      var node = el('option', '', o[1]);
      node.value = o[0];
      node.selected = o[0] === (list[round - 1] || '');
      return node;
    }));
    select.onchange = function () {
      var next = [];
      for (var i = 0; i < view.settings.rounds; i++) next.push(i === round - 1 ? select.value : list[i] || '');
      change(select, 'roundCategories', next);
    };
    return el('label', 'row', el('span', '', label), select);
  }

  var MODES = [['bluff', 'Bluff'], ['quick', 'Quick quiz'], ['master', 'QuizMaster']];
  var ABOUT = {
    bluff: 'Make up wrong answers, then spot the true one.',
    quick: 'No writing. Just choose the right answer.',
    master: 'You ask the questions and mark the answers. Everyone else types what they think is right.'
  };

  function settingsForm() {
    var bluff = view.settings.mode === 'bluff'; // the others have no wrong answers to write, so nobody can be fooled
    if (isMaster()) return masterForm();
    var more = el('details', '', el('summary', '', 'More settings'),
      choice('truthPoints', bluff ? 'Points for the truth' : 'Points for a correct answer', POINTS([0, 250, 500, 750, 1000, 1500, 2000])),
      bluff && choice('foolPoints', 'Points for each person fooled', POINTS([0, 100, 250, 500, 750, 1000])),
      bluff && toggle('scaleFooling', 'Fewer fooling points in large groups'),
      toggle('doubleFinal', 'Final question counts double'),
      timings(),
      bluff && choice('shown', 'Fake answers shown', [[0, 'Automatic']].concat(range(3, 11))),
      toggle('scaleTeams', 'Scale up short-handed teams'),
      bluff && toggle('foolTeammates', 'Points for fooling a teammate'),
      comforts(),
      reportsToggle(),
      categories(),
      button('Reset to defaults', 'quiet', function (b) {
        var defaults = JSON.parse(JSON.stringify(DEFAULTS));
        defaults.title = view.settings.title;
        if (view.family) defaults.source = 'family';
        act(b, 'settings', { settings: defaults }).then(function (next) { if (next) Dom.store('settings', null); });
      }));
    more.open = moreOpen;
    more.ontoggle = function () { moreOpen = more.open; };
    return [el('h2', '', 'Game settings'),
      choice('mode', 'Game', MODES),
      el('p', 'hint', ABOUT[view.settings.mode]),
      choice('teams', 'Play', PLAY),
      choice('questions', 'Questions', range(3, 20)),
      more];
  }

  function masterForm() {
    var rounds = [];
    for (var i = 1; i <= view.settings.rounds; i++) rounds.push(roundCategory(i, 'Round ' + i));
    var more = el('details', '', el('summary', '', 'More settings'), warning(), comforts());
    more.open = moreOpen;
    more.ontoggle = function () { moreOpen = more.open; };
    return [el('h2', '', 'Game settings'),
      choice('mode', 'Game', MODES),
      el('p', 'hint', ABOUT.master),
      choice('teams', 'Play', PLAY),
      view.settings.teams ? el('p', 'hint', 'Each team shares one answer sheet, and anyone in the team can fill it in.') : null,
      choice('rounds', 'Rounds', range(1, 10)),
      choice('perRound', 'Questions in each round', range(1, 15)),
      quizTime(),
      el('p', 'hint', view.settings.quizSecs ? 'The next question follows when time is up. You can pause at any time.' : 'You move on to each question yourself.'),
      el('h2', '', 'What each round is about'), rounds,
      more];
  }

  var PLAY = [[0, 'Individually'], [2, '2 teams'], [3, '3 teams'], [4, '4 teams'], [5, '5 teams'], [6, '6 teams']];

  // Must match DEFAULT_SETTINGS in supabase/functions/_shared/rules.mjs.
  var DEFAULTS = {
    title: '', mode: 'bluff', teams: 0, questions: 8, rounds: 4, perRound: 5, quizSecs: 60, roundCategories: [], truthPoints: 1000, foolPoints: 500, scaleFooling: true, doubleFinal: true,
    writeSecs: 45, voteSecs: 20, quickSecs: 30, warnSecs: 5, shown: 0, scaleTeams: true, foolTeammates: false, categories: [],
    source: 'library', reports: true, sound: true, music: true, phrases: false, teleprinter: true, read: 'off'
  };

  /** Brings back the host's settings from last time, once per room. */
  function restoreSettings(first) {
    var last = Dom.store('settings');
    if (!last || !first.me.isHost || first.stage !== 'lobby' || first.gameNo !== 1 || Dom.store('restored') === code) return;
    Dom.store('restored', code);
    delete last.title; // each game has its own
    delete last.source; // decided by whether this room has a family code
    if (last.quickSecs === undefined) {
      // Saved before January 2027, when Bluff's times became shorter and Quick quiz got its own. The old usual times give way to the new ones.
      last.quickSecs = last.voteSecs;
      if (last.writeSecs === 60) delete last.writeSecs;
      if (last.voteSecs === 30) delete last.voteSecs;
    }
    var known = first.categories.map(function (c) { return c.name; });
    last.categories = (last.categories || []).filter(function (c) { return known.indexOf(c) >= 0; });
    last.roundCategories = (last.roundCategories || []).map(function (c) { return known.indexOf(c) >= 0 ? c : ''; });
    act(null, 'settings', { settings: last });
  }

  function question() {
    section('question', 0, function () {
      return [el('p', 'hint', 'Question ' + view.roundNo + ' of ' + view.settings.questions +
        (view.question.setBy ? ', set by ' + view.question.setBy : '')), el('h2', '', view.question.text), picture()];
    });
  }

  function picture() {
    if (!view.question.picture) return null;
    var img = el('img', 'picture');
    img.src = view.question.picture;
    img.alt = 'The picture for this question';
    return img;
  }

  function sitOut() {
    section('sitting', 0, function () {
      return [el('p', 'watch', 'This one\'s yours'),
        el('p', 'hint', 'You set this question, so sit back and keep a straight face. You score when your wrong answers fool people.')];
    });
  }

  function write() {
    if (tvFirst() && !sittingOut()) return lookUp();
    question();
    if (sittingOut()) return sitOut();
    section('answer', view.me.answer, function () {
      if (view.me.answer) return [el('p', 'mine', view.me.answer), el('p', 'hint', 'Saved. Waiting for the others.')];
      var input = el('textarea');
      input.id = 'fake';
      input.maxLength = 60;
      input.rows = 2;
      input.value = draft;
      input.oninput = function () { draft = input.value; };
      input.onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); send(); } };
      var label = el('label', '', 'Make up an answer that sounds true');
      label.htmlFor = 'fake';
      var go = button('Send', 'big', send);
      function send() {
        if (go.disabled) return;
        if (!draft.trim()) return BriefMessage.show('Type an answer first', go, { durationMs: 1800 });
        act(go, 'submit', { stage: 'write', roundNo: view.roundNo, text: draft });
      }
      return [label, input, go];
    });
  }

  function vote() {
    if (tvFirst() && !sittingOut()) return lookUp();
    question();
    if (sittingOut()) return sitOut();
    section('options', [view.me.vote, chosen, view.options], function () {
      var pick = view.me.vote || chosen;
      return [el('p', 'hint', pick ? (isQuick() ? 'Answer' : 'Vote') + ' saved. Waiting for the others.' : isQuick() ? 'Choose the right answer' : 'Which one is true?'),
        view.options.map(function (o) {
          var b = button(o.text, 'option' + (pick === o.key ? ' picked' : ''), function () {
            chosen = o.key;
            draw();
            act(null, 'submit', { stage: 'vote', roundNo: view.roundNo, option: o.key }).then(function (ok) {
              if (!ok) { chosen = null; draw(); }
            });
          });
          b.disabled = !!pick;
          return b;
        }),
        view.me.answer && !view.me.shown ? el('p', 'hint', 'Your own answer wasn\'t chosen this time.') : null];
    });
  }

  function reveal(shown) {
    section('result', [shown, view.settings.reports], function () {
      if (!shown) return el('p', 'watch', 'Watch the TV');
      return result();
    });
  }

  function result() {
    var g = view.me.gain;
    var total = g.truth + g.fool;
    var mine = view.reveal.options.filter(function (o) { return o.authors.indexOf(view.me.id) >= 0; })[0];
    var truth = view.reveal.options.filter(function (o) { return o.kind === 'truth'; })[0];
    var lines = [];
    if (view.reveal.setter === view.me.id) return setterResult(total);
    if (isQuick()) return quickResult(truth);
    if (g.truth) lines.push('You found the truth: ' + number(g.truth));
    if (g.fool) lines.push('Your answer fooled ' + Dom.plural(mine.voters.length, 'person', 'people') + ': ' + number(g.fool));
    if (!total) lines.push(mine ? 'No points this time' : view.me.answer ? 'Your answer wasn\'t chosen this time' : 'No points this time');
    return [el('p', 'gain', total ? '+' + number(total) : '0'), lines.map(function (l) { return el('p', '', l); }),
      el('p', 'hint', 'The truth: ' + truth.text), report()];
  }

  function setterResult(total) {
    var fooled = view.reveal.options.reduce(function (n, o) { return n + (o.kind === 'sample' ? o.voters.length : 0); }, 0);
    return [el('p', 'gain', total ? '+' + number(total) : '0'),
      el('p', '', fooled ? 'Your wrong answers fooled ' + Dom.plural(fooled, 'person', 'people') : 'Your wrong answers fooled nobody this time'),
      view.me.gain.average && total ? el('p', 'hint', 'You get the average of everyone else\'s scores, because it was higher.') : null];
  }

  function quickResult(truth) {
    var right = view.me.vote === truth.key;
    var gain = view.me.gain.truth;
    var chosen = view.reveal.options.filter(function (o) { return o.key === view.me.vote; })[0];
    return [el('p', 'gain', gain ? '+' + number(gain) : '0'),
      el('p', '', right ? 'Correct!' : chosen ? 'You chose ' + chosen.text : 'You didn\'t answer in time'),
      el('p', 'hint', 'The answer: ' + truth.text), report()];
  }

  function report() {
    if (!view.settings.reports) return null;
    return button('Report a problem with this question', 'link', function (b) {
      ask('Report this question as wrong or poor? It won\'t be used again until it has been checked.', 'Report it').then(function (yes) {
        if (!yes) return;
        act(b, 'flag', { reason: 'Reported by ' + view.me.name }).then(function (ok) {
          if (!ok) return;
          BriefMessage.show('Thanks, reported', b, { durationMs: 1500 });
          b.disabled = true;
        });
      });
    });
  }

  function nth(n) {
    var ends = ['th', 'st', 'nd', 'rd'];
    return n + (ends[(n % 100 - 20) % 10] || ends[n % 100] || ends[0]);
  }

  /** "1st of 6", or "tied 1st of 6" if somebody else has the same place. */
  function standing(mine, all) {
    var level = all.filter(function (x) { return x.rank === mine.rank; }).length > 1;
    return (level ? 'tied ' : '') + nth(mine.rank) + ' of ' + all.length;
  }

  function place() {
    if (isMaster()) return quizPlace();
    var me = view.players.filter(function (p) { return p.id === view.me.id; })[0];
    var team = view.teams.filter(function (t) { return t.team === view.me.team; })[0];
    return [team ? el('p', 'place', TEAMS[team.team] + ' team: ' + standing(team, view.teams)) : null,
      el('p', team ? '' : 'place', 'You are ' + standing(me, view.players)),
      el('p', 'gain', number(me.score))];
  }

  /* ---------- QuizMaster mode ---------- */

  function saveAnswer(id, text) {
    return api('quizAnswer', { id: id, text: text }).then(function (next) { sync.accept(next); });
  }

  /** If the quizmaster has scrolled down to some answers, they stay where they are when a question arrives above them. */
  function keepPlace() {
    var node = sections.panel && sections.panel.node;
    var boxes = node && node.getBoundingClientRect().top < 0 ? [].slice.call(node.querySelectorAll('.question-box')) : [];
    var first = boxes.filter(function (b) { return b.getBoundingClientRect().bottom > 80; })[0];
    var top = first && first.getBoundingClientRect().top;
    return function () {
      if (!first || document.body.contains(first)) return;
      var now = node.querySelector('.question-box[data-id="' + first.dataset.id + '"]');
      if (now) window.scrollBy(0, now.getBoundingClientRect().top - top);
    };
  }

  /** The quizmaster's panel, or a player's answer sheet. */
  function quiz() {
    if (view.me.isHost) {
      if (!panel) {
        panel = QuizMaster.create({
          view: function () { return view; }, act: act, api: api, ask: ask, redraw: draw
        });
      }
      // Above the answers being marked, but below the button for the next round.
      if (view.stage !== 'scores') leaderboard();
      var hold = keepPlace();
      section('panel', panel.looks().concat([view.settings.roundCategories, view.categories]), function () { return panel.draw(roundCategory); });
      if (view.stage === 'scores') leaderboard();
      return hold();
    }
    if (view.me.out) return section('panel', 0, function () { return el('p', 'watch', 'Connect again to carry on as quizmaster'); });
    if (view.stage !== 'quiz') {
      section('note', view.stage, function () {
        return el('p', 'hint', view.stage === 'check' ? 'The round is complete. The quizmaster is checking the answers.' : view.stage === 'answers' ? 'Watch the TV for the answers.' : '');
      });
    }
    if (view.stage === 'scores') section('place', [view.players, view.teams, view.me.rounds], quizPlace);
    if (!sheet) {
      sheet = AnswerSheet.create(saveAnswer, sync.now);
      section('answer-sheet', 0, function () { return [el('h2', '', 'Round ' + view.quiz.round + ' of ' + view.quiz.rounds + ': ' + view.quiz.category), sheet.node]; });
    }
    sheet.update(view);
  }

  /** Everyone's places so far, for the quizmaster. A round is added once the TV has shown all its answers. */
  function leaders() {
    var all = view.settings.teams ? view.teams : view.players;
    return el('ol', 'tally leaders', all.map(function (x) {
      var level = all.filter(function (y) { return y.rank === x.rank; }).length > 1;
      return el('li', '', el('span', '', el('small', '', nth(x.rank) + (level ? '=' : '')), ' ', x.team && !x.name ? TEAMS[x.team] + ' team' : x.name), el('strong', '', number(x.score)));
    }));
  }

  function leaderboard() {
    var when = view.stage === 'scores' ? 'scores' : 'other';
    var done = view.quiz.round - (view.stage === 'scores' ? 0 : 1);
    section('leaders', [view.players, view.teams, done], function () {
      var box = el('details', 'fold', el('summary', '', 'Leaderboard ', el('small', '', done ? 'After round ' + done + ' of ' + view.quiz.rounds : 'No scores yet')),
        done ? leaders() : null,
        when === 'other' ? el('p', 'hint', 'Round ' + view.quiz.round + ' is added when the TV has shown all its answers.') : null);
      box.open = boardOpen[when];
      box.ontoggle = function () { boardOpen[when] = box.open; };
      return box;
    });
  }

  function quizPlace() {
    if (view.me.out) return leaders();
    var mine = view.settings.teams ? view.teams.filter(function (t) { return t.team === view.me.team; })[0]
      : view.players.filter(function (p) { return p.id === view.me.id; })[0];
    if (!mine) return null;
    var all = view.settings.teams ? view.teams : view.players;
    return [el('p', 'place', (view.settings.teams ? TEAMS[mine.team] + ' team: ' : 'You are ') + standing(mine, all)),
      el('ol', 'tally', view.me.rounds.map(function (r) {
        return el('li', '', el('span', '', 'Round ' + r.round), el('strong', '', view.stage === 'scores' && r.round === view.quiz.round ? r.score + ' of ' + view.quiz.count : r.score));
      }), el('li', 'total', el('span', '', view.stage === 'final' ? 'Final total' : 'Game total'), el('strong', '', number(mine.score))))];
  }

  function scores() {
    if (isMaster()) return quiz();
    section('place', [view.players, view.teams], place);
  }

  function final() {
    if (tvFirst()) {
      section('place', 'tally', function () { return [el('h2', '', 'Watch the TV'), el('p', 'hint', 'Adding up the final scores…')]; });
      return;
    }
    section('place', [view.players, view.teams, view.me.rounds], function () { return [el('h2', '', 'Game over'), place()]; });
    section('again', [view.me.isHost, !!Account.get()], function () {
      return [view.me.isHost ? another('big') : null, Account.get() ? button('Main page', 'quiet', mainPage) : null];
    });
  }

  function another(style) {
    return button('Start another game', style, function (b) { act(b, 'again'); });
  }

  var STAGES = { lobby: lobby, write: write, vote: vote, reveal: reveal, scores: scores, final: final, quiz: quiz, check: quiz, answers: quiz };

  /* ---------- Host controls and the menu ---------- */

  function hostPlayer() { return isMaster() ? view.quizmaster : view.players.filter(function (p) { return p.isHost; })[0]; }

  function becomeHost(anchor) {
    var fresh = !hostPlayer();
    act(anchor, 'takeHost', { session: Account.token() }).then(function (next) {
      if (next && fresh) restoreSettings(next); // don't change the settings of a game someone else set up
    });
  }

  /** Connects, then runs the game if nobody else is. */
  function connectToHost() {
    Account.connect('Connect with a host account to run this game.').then(function (me) {
      if (me && view && !hostPlayer()) becomeHost(null);
    });
  }

  /** Whether the question has a sound that the TV has already played. */
  function canReplay() {
    return !!view.question && !!view.question.sound && !tvFirst() && !(view.stage === 'quiz' && sync.now() < view.startAt) &&
      ['write', 'vote', 'reveal', 'quiz', 'answers'].indexOf(view.stage) >= 0;
  }

  function controls() {
    var stage = view.stage;
    var host = view.me.isHost;
    var timed = stage === 'write' || stage === 'vote';
    var parts = [];
    if (host && !isMaster() && (stage === 'reveal' || stage === 'scores')) {
      parts.push(button(stage === 'reveal' && !revealed() ? 'Skip ahead' : 'Next', 'big', function (b) { act(b, 'next', here()); }));
    }
    if (host && canReplay()) parts.push(button('Play the sound again', 'quiet', function (b) { act(b, 'replay'); }));
    if (!hostPlayer()) {
      parts.push(el('p', 'hint', 'This game needs someone to run it.'),
        Account.get() ? button('Run this game', '', becomeHost) : button('Connect to run this game', 'quiet', connectToHost));
    }
    var items = [];
    if (host && timed) {
      items.push(button(view.paused ? 'Carry on' : 'Pause', 'quiet', function (b) { act(b, view.paused ? 'resume' : 'pause'); }));
      items.push(button('Stop waiting and move on', 'quiet', function (b) {
        var at = here();
        ask('Move on without the people who haven\'t finished?', 'Move on').then(function (yes) { if (yes) act(b, 'next', at); });
      }));
      items.push(button('Skip this question', 'quiet', function (b) {
        var at = here();
        ask('Skip this question? Nobody will score.', 'Skip it').then(function (yes) { if (yes) act(b, 'skip', at); });
      }));
      items.push(el('div', '', timings()));
    }
    if (host && stage !== 'lobby' && stage !== 'final') items.push(el('div', '', isMaster() ? [quizTime(), warning()] : null, comforts(), isMaster() ? null : reportsToggle()));
    if (stage !== 'lobby' && stage !== 'final' && view.family && view.family.setters.length && !view.me.out) {
      items.push(el('div', '', setterChoice('Your family questions')));
    }
    if (host && stage === 'final') items.push(another('quiet'));
    if (host && stage !== 'final' && view.players.length > (isMaster() ? 0 : 1)) {
      var others = el('select', '', el('option', '', 'Remove a player…'), view.players.filter(function (p) { return !p.isHost; }).map(function (p) {
        var o = el('option', '', p.name);
        o.value = p.id;
        return o;
      }));
      others.setAttribute('aria-label', 'Remove a player');
      others.onchange = function () {
        var id = others.value;
        var name = others.options[others.selectedIndex].text;
        others.selectedIndex = 0;
        ask('Remove ' + name + ' from the game?', 'Remove', true).then(function (yes) { if (yes) act(others, 'remove', { playerId: id }); });
      };
      items.push(others);
    }
    if (host && stage !== 'lobby' && stage !== 'final') {
      items.push(button('End the game', 'quiet', function (b) {
        ask('End the game now and show the final scores?' + (stage === 'quiz' || stage === 'check' ? ' This round won\'t count.' : ''), 'End it', true).then(function (yes) { if (yes) act(b, 'end'); });
      }));
    }
    if (!host && hostPlayer() && !Account.get()) items.push(button('Connect to a host account', 'quiet', connectToHost));
    if (!host && hostPlayer() && Account.get()) {
      items.push(button('Take over as host', 'quiet', function (b) {
        ask('Take over running the game? Do this if the host\'s phone has stopped working.', 'Take over').then(function (yes) { if (yes) becomeHost(b); });
      }));
    }
    if (Account.get()) {
      items.push(button('Account: ' + Account.get().nickname, 'quiet', function () {
        Account.menu(host ? 'If you sign out, this game will need someone else to run it.' : '');
      }));
    }
    if (Account.get()) {
      items.push(button('Main page', 'quiet', mainPage), el('p', 'hint', 'You stay in the game. To come back, enter room code ' + code + ' there.'));
    }
    items.push(button('Leave the game', 'quiet', function (b) {
      ask(host ? 'Leave this game? Someone else with a host account will have to run it.' : 'Leave this game?', 'Leave', true).then(function (yes) {
        if (!yes) return;
        b.disabled = true;
        api('leave').then(function () { gone({ message: 'You have left the game. Room ' + code }); }, function () { b.disabled = false; });
      });
    }));
    var menu = el('details', 'menu', el('summary', '', host ? 'Host menu' : 'Menu'), items);
    menu.open = menuOpen;
    menu.ontoggle = function () { menuOpen = menu.open; };
    parts.push(menu);
    return parts;
  }

  /** Sent with a feedback report, because the address holds only the room. */
  window.feedbackContext = function () {
    return view ? { room: code, game: view.gameNo, mode: view.settings.mode, stage: view.stage, round: view.roundNo, host: view.me.isHost } : {};
  };

  /* ---------- Start ---------- */

  document.addEventListener('click', function unlock() {
    if (!view || !view.me.isHost || view.settings.read !== 'phone') return;
    document.removeEventListener('click', unlock);
    Voice.unlock();
  });
  document.addEventListener('visibilitychange', keepAwake);

  function run() {
    var trouble = document.getElementById('trouble');
    var first = true;
    page(el('p', 'hint', 'Connecting…'));
    sync = RoomSync.start({
      code: code,
      spreadMs: 400,
      load: function () { return api('state'); },
      pollMs: function (v, connected) { 
        // Answers in QuizMaster mode send no signal: the quizmaster and teammates look for them.
        if (v && v.stage === 'quiz') return v.me.isHost ? 3000 : v.settings.teams || !connected ? 5000 : 15000;
        return v && v.stage === 'lobby' ? 4000 : connected ? 15000 : 4000;
      },
      onView: function (v) {
        trouble.hidden = true;
        onView(v);
        if (first) { first = false; restoreSettings(v); }
      },
      onError: function (e) {
        if (e.code === 'NOT_IN_GAME' || e.code === 'NO_ROOM') gone(e);
        else trouble.hidden = false;
      }
    });
  }

  document.addEventListener('quizgame:account', function () {
    if (hostLine) drawHostLine();
    if (view && sync) { draw(); sync.refresh(); }
  });

  setInterval(function () {
    if (!view || !sync) return;
    Voice.follow(view, sync.now());
    if (sheet) sheet.tick();
    if (view.stage === 'reveal' || (view.stage === 'quiz' && view.me.isHost)) draw(); // the result appears when the TV has finished
    else if (waiting !== tvFirst()) onView(view);
    else tick();
  }, 250);

  if (!/^[A-Z]{4}$/.test(code)) noRoom();
  else if (saved) run();
  else joinForm();
})();
