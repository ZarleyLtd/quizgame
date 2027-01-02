import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../supabase/functions/_shared/rules.mjs';
import * as M from '../supabase/functions/_shared/master.mjs';

const now = Date.now();
// Made-up questions: real ones never go in this repo.
const question = (i, answer, accepted = []) => ({ id: 'q' + i, text: `Test question ${i}?`, answer, accepted, samples: [], fact: null });
const row = (i, answer, answers = {}, result = null) => ({
  id: 'r' + i, quiz_round: 1, round_no: 100 + i, question_id: 'q' + i, question: question(i, answer), picture_url: null, result,
  answers: Object.entries(answers).map(([entrant, text]) => ({ entrant, text, player_id: entrant, updated_at: new Date(now).toISOString() })),
});
const people = ['host', 'a', 'b', 'c'].map((id, i) => ({ id, name: id.toUpperCase(), team: i ? 1 + (i % 2) : 1, connected: !i, left_at: null, truth_score: 0, fool_score: 0 }));
const snap = (stage, sheet, quiz = {}, settings = {}) => ({
  game: { id: 'g', code: 'TEST', stage, version: 1, game_no: 1, round_no: 100, stage_at: new Date(now).toISOString(), host_id: 'host', settings: { mode: 'master', ...settings },
    quiz: { round: 1, count: sheet.length, shown: sheet.length, at: 1, fresh: false, skipped: [], checked: [], scores: {}, category: 'Test', ...quiz } },
  players: people, round: null, question: null, answers: [], votes: [], sheet,
});

test('answers are marked by the app until the quizmaster decides', () => {
  const r = row(1, 'Purple Teapot');
  assert.deepEqual(M.judge(r, 'the purple teapot'), { ok: true, look: false }, 'the real answer needs no look');
  assert.deepEqual(M.judge(r, 'purpel teapot'), { ok: true, look: true }, 'a typo');
  assert.deepEqual(M.judge(r, 'kettle'), { ok: false, look: true });
  r.result = { marks: { KETTLE: true } };
  assert.deepEqual(M.judge(r, 'A Kettle!'), { ok: true, look: false }, 'the same answer from anyone else');
  assert.equal(M.judge(row(2, '1945'), '1946').ok, false, 'a year is not a typo');
  assert.deepEqual(M.judge(row(2, '7'), 'seven'), { ok: true, look: false });
  assert.equal(M.judge(row(2, 'constructor'), 'toString').ok, false);
});

test('only an answer nobody has marked yet is brought to the quizmaster', () => {
  let s = snap('quiz', [row(1, 'Teapot', { a: 'kettle', b: 'teapot' })]);
  assert.deepEqual([M.masterSheet(s)[0].look, M.masterSheet(s)[0].missing], [1, ['C']]);
  const patch = M.seenPatch(s, { r1: ['KETTLE', 'TEAPOT'] });
  s = snap('quiz', [row(1, 'Teapot', { a: 'kettle', b: 'Kettle', c: 'teapot' }, patch.sheet[0].result)]);
  assert.equal(M.masterSheet(s)[0].look, 0, 'changed to an answer already marked');
  s = snap('quiz', [row(1, 'Teapot', { a: 'saucer' }, patch.sheet[0].result)]);
  assert.deepEqual([M.masterSheet(s)[0].look, M.masterSheet(s)[0].changed], [1, true]);
  s = snap('check', [row(1, 'Teapot', { a: 'kettle', b: 'mug' })]);
  assert.deepEqual(Object.keys(M.checkedPatch(s, { r1: ['KETTLE'] }, now).sheet[0].result.marks), ['KETTLE'], 'an answer that arrived unseen is not accepted');
});

test('scores count when the round is checked, and change with a later mark', () => {
  const s = snap('check', [row(1, 'Teapot', { a: 'teapot', b: 'kettle' }), row(2, 'Mug', { a: 'mug', b: 'mug', c: '' })]);
  const { game } = M.checkedPatch(s, {}, now);
  assert.deepEqual([game.stage, game.quiz.at, game.quiz.scores[1]], ['answers', 1, { a: 2, b: 1 }]);
  const later = snap('scores', s.sheet, game.quiz);
  assert.deepEqual(M.markPatch(later, { id: 'r1', key: 'KETTLE', ok: true }).game.quiz.scores[1], { a: 2, b: 2 });
  assert.equal(M.markPatch(later, { id: 'r1', key: 'NOBODY SAID THIS', ok: true }), null);
  assert.deepEqual(M.tvView(later, now).players.map((p) => [p.id, p.score, p.rank]), [['a', 2, 1], ['b', 1, 2], ['c', 0, 3]]);
  assert.equal(M.tvView(snap('answers', s.sheet, game.quiz), now).players[0].score, 0, 'not before the answers have been shown');
});

test('no answers reach players until the TV has shown them', () => {
  const sheet = [row(1, 'Teapot', { a: 'kettle' }), row(2, 'Saucer'), row(3, 'Spoon')];
  for (const [stage, quiz, secret] of [['quiz', { shown: 2, at: 2 }, /teapot|saucer|spoon|Test question 3/i], ['check', {}, /teapot|saucer|spoon/i], ['answers', { at: 1 }, /saucer|spoon/i]]) {
    const s = snap(stage, sheet, quiz);
    assert.doesNotMatch(JSON.stringify(M.playerView(s, people[1], now)), secret, stage);
    assert.doesNotMatch(JSON.stringify(M.tvView(s, now)), secret, stage + ' on the TV');
  }
  const s = snap('quiz', sheet, { shown: 1 });
  assert.match(JSON.stringify(M.playerView(s, people[0], now)), /spoon/i, 'the quizmaster sees everything');
  s.players = people.map((p) => ({ ...p, connected: false }));
  assert.doesNotMatch(JSON.stringify(M.playerView(s, s.players[0], now)), /teapot|spoon/i, 'but not once signed out');
});

test('a team shares one sheet, and the quizmaster is in no team', () => {
  const s = snap('quiz', [row(1, 'Teapot', { t2: 'teapot' })], {}, { teams: 2 });
  assert.deepEqual(M.entrants(s).map((e) => e.name), ['Red', 'Blue']);
  assert.equal(M.playerView(s, people[1], now).sheet[0].mine, 'teapot');
  assert.equal(M.playerView(s, people[3], now).sheet[0].mine, 'teapot', 'a teammate');
  assert.equal(M.playerView(s, people[2], now).sheet[0].mine, '');
  assert.equal(M.playerView(s, people[0], now).me.team, null);
  assert.equal(M.startProblem({ ...s, players: people.slice(0, 2) }), 'Every team needs at least one player');
  assert.match(M.startProblem({ ...s, players: people.slice(0, 1) }), /doesn't play/);
});

test('questions are shown in order, and unshown ones are dropped when a round ends early', () => {
  const s = snap('quiz', [row(1, 'A1'), row(2, 'B2'), row(3, 'C3')], { shown: 1, at: 1 });
  assert.equal(M.showPatch(s, 3, now), null, 'no skipping ahead');
  assert.deepEqual([M.showPatch(s, 2, now).game.quiz.shown, M.showPatch(s, 2, now).used], [2, 'q2']);
  assert.equal(M.swapPatch(s, 'r1', { id: 'q9' }), null, 'already shown');
  assert.deepEqual(M.swapPatch(s, 'r2', { id: 'q9' }).game.quiz.skipped, ['q2']);
  assert.deepEqual(M.completePatch(s, now).drop, ['r2', 'r3']);
  assert.equal(M.completePatch(snap('quiz', s.sheet, { shown: 0 }), now), null);
  assert.equal(M.nextAnswer(snap('answers', s.sheet, { at: 3 }), now).game.stage, 'scores');
});

test('settings for rounds', () => {
  const s = R.mergeSettings({}, { mode: 'master', rounds: 6, perRound: 99, roundCategories: ['Test', 5] });
  assert.deepEqual([s.mode, s.rounds, s.perRound, s.roundCategories], ['master', 6, 5, ['Test', '']]);
  assert.deepEqual(R.mergeSettings(s, { rounds: 2, roundCategories: ['X'] }, true).rounds, 6, 'fixed once started');
});

test('marking an answer never moves it', () => {
  const sheet = (result) => [row(1, 'Teapot', { a: 'kettle', b: 'teapot', c: 'mug' }, result)];
  const order = (result) => M.masterSheet(snap('quiz', sheet(result)))[0].answers.map((a) => a.key);
  assert.deepEqual(order(null), ['KETTLE', 'TEAPOT', 'MUG']);
  assert.deepEqual(order({ marks: { MUG: true, KETTLE: false }, checked: true }), order(null));
});

test('the timer asks the next question, and pauses', () => {
  const sheet = [row(1, 'Teapot'), row(2, 'Mug')];
  const settings = { quizSecs: 30, teleprinter: false };
  const at = (game, quiz) => { const s = snap('quiz', sheet, quiz, settings); Object.assign(s.game, game); return s; };
  const first = M.showPatch(at({}, { shown: 0, at: 0 }), 1, now).game;
  assert.equal(Date.parse(first.deadline), now + 30000);
  const s = at(first, first.quiz);
  assert.equal(M.isDue(s, now + 31000), false, 'leaves time for the last answers to arrive');
  assert.equal(M.isDue(s, now + 31600), true);
  assert.equal(M.isDue(at({ ...first, paused: true, deadline: null, left_ms: 9000 }, first.quiz), now + 99000), false);
  const second = M.timeUp(s, now + 31600).game;
  assert.deepEqual([second.quiz.at, second.quiz.fresh, Date.parse(second.deadline)], [2, true, now + 61600]);
  const back = M.showPatch(at(second, second.quiz), 1, now + 41600).game;
  assert.deepEqual([back.paused, back.left_ms, back.deadline, back.quiz.at], [true, 20000, null, 1], 'an earlier question pauses it');
  const last = M.timeUp(at(second, second.quiz), now + 99999);
  assert.deepEqual([last.game.deadline, last.game.quiz.timeUp, last.game.stage], [null, true, undefined], 'the round stays open');
  assert.equal(M.showPatch(snap('quiz', sheet, { shown: 0, at: 0 }, { quizSecs: 0 }), 1, now).game.deadline, null, 'no timer');
});

test('the final countdown locks the round', () => {
  const sheet = [row(1, 'Teapot'), row(2, 'Mug')];
  assert.equal(M.finalPatch(snap('quiz', sheet, { shown: 1 }), 30, now), null, 'not before the last question');
  for (const secs of [NaN, 0, 3, 999]) assert.equal(M.finalPatch(snap('quiz', sheet), secs, now), null);
  const short = M.finalPatch(snap('quiz', sheet), 5, now).game;
  assert.equal(Date.parse(short.deadline), now + 5000, 'the usual length');
  const s = snap('quiz', sheet);
  Object.assign(s.game, M.finalPatch(s, 30, now).game);
  assert.deepEqual([Date.parse(s.game.deadline), M.tvView(s, now).quiz.closing, M.isDue(s, now + 30000), M.isDue(s, now + 31600)], [now + 30000, true, false, true]);
  assert.equal(M.showPatch(s, 1, now), null, 'the TV stays on the countdown');
  const locked = M.timeUp(s, now + 31600).game;
  assert.deepEqual([locked.stage, locked.deadline, locked.quiz.closing], ['check', null, false]);
  const stopped = M.finalPatch(s, 0, now).game;
  assert.deepEqual([stopped.stage, stopped.deadline, stopped.quiz.closing, stopped.quiz.timeUp], [undefined, null, false, true]);
});

test('players see their score for each round once it is out', () => {
  const quiz = { round: 2, checked: [1, 2], scores: { 1: { a: 3 }, 2: { a: 1, b: 2 } } };
  const rounds = (stage, who) => M.playerView(snap(stage, [row(1, 'Teapot')], quiz), people[who], now).me.rounds;
  assert.deepEqual(rounds('scores', 1), [{ round: 1, score: 3 }, { round: 2, score: 1 }]);
  assert.deepEqual(rounds('final', 2), [{ round: 1, score: 0 }, { round: 2, score: 2 }]);
  assert.equal(rounds('answers', 1), undefined, 'not before all the answers have been shown');
  assert.equal(rounds('scores', 0), undefined, 'the quizmaster has none');
});
