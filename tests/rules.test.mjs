import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../supabase/functions/_shared/rules.mjs';
import * as S from '../supabase/functions/_shared/stages.mjs';

const settings = (x = {}) => ({ ...R.DEFAULT_SETTINGS, ...x });
const people = (n, team = () => null) => Array.from({ length: n }, (_, i) => ({
  id: 'p' + i, name: 'P' + i, team: team(i), shown: 0, turns: 0, truth_score: 0, fool_score: 0, connected: i === 0, left_at: null,
}));
// Made-up question: real ones never go in this repo.
const Q = { id: 'q', text: 'Test question?', answer: 'Purple Teapot', accepted: ['Violet teapot'], samples: ['Red kettle', 'Green mug', 'Blue spoon', 'Old boot'], category: 'Test', fact: 'Secret fact' };

test('close answers are caught, different ones are not', () => {
  for (const t of ['purple teapot', 'A PURPLE TEAPOT!', 'Purple tea pot', 'purpel teapot', 'It was a purple teapot', 'violet teapot'])
    assert.ok(R.isTooClose(t, Q), t);
  for (const t of ['Purple', 'Teapot', 'purple kettle', 'a hat']) assert.ok(!R.isTooClose(t, Q), t);
  assert.ok(!R.isTooClose('1924', { answer: '1923' }));
  assert.ok(R.isTooClose('12,000', { answer: '12000' }));
  assert.ok(R.isTooClose('café', { answer: 'CAFE' }));
  assert.ok(!R.isTooClose('cat', { answer: 'bat' }));
});

test('up to 11 players: every answer is shown; 12 or more: eleven', () => {
  for (const [n, want] of [[3, 3], [8, 8], [11, 11], [12, 11], [24, 11]]) {
    const p = people(n);
    const a = p.map((x, i) => ({ player_id: x.id, text: 'LIE ' + 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[i].repeat(4) }));
    assert.equal(R.chooseShown(a, p, settings()).length, want);
  }
});

test('teams get equal numbers shown', () => {
  for (const [teams, per] of [[2, 5], [3, 3], [4, 2], [5, 2], [6, 1]]) {
    const p = people(30, (i) => (i % teams) + 1);
    const shown = R.chooseShown(p.map((x) => ({ player_id: x.id, text: 'L' + x.id })), p, settings({ teams }));
    for (let t = 1; t <= teams; t++) assert.equal(shown.filter((s) => p.find((x) => x.id === s.authors[0]).team === t).length, per);
  }
});

test('the host chooses how many are shown, never more than fit with the truth', () => {
  assert.equal(R.mergeSettings({}, { shown: 11 }).shown, 11);
  assert.equal(R.mergeSettings({}, { shown: 12 }).shown, 0);
  for (let shown = 3; shown <= 11; shown++) {
    assert.equal(R.quota(settings({ shown })).total, shown);
    for (let teams = 2; teams <= 6; teams++) {
      const { perTeam } = R.quota(settings({ shown, teams }));
      assert.ok(perTeam >= 1 && perTeam * teams <= 11, shown + ' shown, ' + teams + ' teams');
    }
  }
});

test('turns rotate evenly: 22 players, 8 questions, four each', () => {
  const p = people(22);
  for (let q = 0; q < 8; q++) {
    for (const s of R.chooseShown(p.map((x) => ({ player_id: x.id, text: 'L' + x.id })), p, settings()))
      p.find((x) => x.id === s.authors[0]).shown++;
  }
  assert.ok(p.every((x) => x.shown === 4));
  assert.deepEqual(R.evenQuestionCounts(settings(), p), [4, 6, 8, 10, 12, 14, 16, 18, 20]);
  assert.deepEqual(R.evenQuestionCounts(settings(), people(5)), []);
});

test('identical answers are merged and credited to both', () => {
  const p = people(3);
  const shown = R.chooseShown([{ player_id: 'p0', text: 'BAREFOOT' }, { player_id: 'p1', text: 'BARE FOOT' }, { player_id: 'p2', text: 'X RAY' }], p, settings());
  assert.equal(shown.length, 2);
  assert.deepEqual(shown.find((s) => s.authors.length === 2).authors.sort(), ['p0', 'p1']);
});

test('options: one truth, filled to five, no clashing samples', () => {
  const o = R.buildOptions({ ...Q, samples: ['Violet teapot', 'red kettle', 'Green mug', 'Blue spoon'] }, [{ player_id: 'p0', text: 'RED KETTLE' }], people(2), settings());
  assert.equal(o.filter((x) => x.kind === 'truth').length, 1);
  assert.equal(o.filter((x) => x.text === 'RED KETTLE').length, 1);
  assert.ok(!o.some((x) => x.text === 'VIOLET TEAPOT'));
  assert.equal(o.length, 4);
  assert.ok(o.every((x) => x.text === x.text.toUpperCase()));
});

test('scoring: truth, fooling, double final', () => {
  const p = people(4);
  const o = [{ key: 'A', kind: 'truth', text: 'T', authors: [] }, { key: 'B', kind: 'player', text: 'L', authors: ['p0'] }];
  const v = [{ player_id: 'p0', option_key: 'A' }, { player_id: 'p1', option_key: 'B' }, { player_id: 'p2', option_key: 'B' }];
  assert.deepEqual(R.scoreRound(o, v, p, settings(), false).gains.p0, { truth: 1000, fool: 1000 });
  assert.deepEqual(R.scoreRound(o, v, p, settings(), true).gains.p0, { truth: 2000, fool: 2000 });
  assert.deepEqual(R.scoreRound(o, v, p, settings({ doubleFinal: false }), true).gains.p0, { truth: 1000, fool: 1000 });
});

test('fooling is worth less in large groups, up to the same maximum', () => {
  assert.equal(R.foolValue(settings(), 7), 500);
  assert.equal(R.foolValue(settings(), 20), 175);
  assert.equal(R.foolValue(settings({ scaleFooling: false }), 20), 500);
});

test('fooling a teammate scores nothing unless allowed; shared lies score once per team', () => {
  const p = people(4, (i) => (i < 2 ? 1 : 2));
  const o = [{ key: 'A', kind: 'truth', authors: [] }, { key: 'B', kind: 'player', authors: ['p0'] }];
  const v = [{ player_id: 'p1', option_key: 'B' }, { player_id: 'p2', option_key: 'B' }];
  assert.equal(R.scoreRound(o, v, p, settings({ teams: 2 }), false).gains.p0.fool, 500);
  assert.equal(R.scoreRound(o, v, p, settings({ teams: 2, foolTeammates: true }), false).gains.p0.fool, 1000);
  o[1].authors = ['p0', 'p1'];
  const g = R.scoreRound(o, [v[1]], p, settings({ teams: 2 }), false).gains;
  assert.equal(g.p0.fool + g.p1.fool, 500);
});

test('team scores match the example in the design document', () => {
  const p = people(9, (i) => (i < 5 ? 1 : 2)).map((x) => ({ ...x, turns: 8 }));
  p[0].truth_score = 6000; p[0].fool_score = 3000; p[5].truth_score = 4000; p[5].fool_score = 4500;
  assert.deepEqual(R.teamScores(p, settings({ teams: 2 })).map((t) => t.score), [9000, 9500]);
  assert.deepEqual(R.teamScores(p, settings({ teams: 2, scaleTeams: false })).map((t) => t.score), [9000, 8500]);
});

test('settings: bad values ignored, only timings change during a game', () => {
  const s = R.mergeSettings({}, { teams: 1, questions: 99, truthPoints: 'x', foolPoints: 250, hack: 1, scaleTeams: false });
  assert.equal(s.teams, 0); assert.equal(s.questions, 8); assert.equal(s.truthPoints, 1000);
  assert.equal(s.foolPoints, 250); assert.equal(s.hack, undefined); assert.equal(s.scaleTeams, false);
  const t = R.mergeSettings(s, { foolPoints: 0, writeSecs: 90 }, true);
  assert.equal(t.foolPoints, 250); assert.equal(t.writeSecs, 90);
});

test('a game name is tidied, and can still be saved as the game starts', () => {
  const s = R.mergeSettings({}, { title: '  Test   night ' }, true);
  assert.equal(s.title, 'Test night');
  assert.equal(R.mergeSettings(s, { title: 5 }).title, 'Test night');
  assert.equal(R.mergeSettings(s, { title: ' ' }).title, '');
  assert.equal([...R.mergeSettings(s, { title: '🎉'.repeat(40) }).title].length, 30);
});

test('teams: shuffle is even, leftovers go to the smallest', () => {
  const sizes = [0, 0, 0, 0];
  for (const { team } of R.shuffleTeams(people(10), 4)) sizes[team - 1]++;
  assert.deepEqual(sizes.sort(), [2, 2, 3, 3]);
  const p = people(4, (i) => [1, 1, 2, null][i]);
  assert.deepEqual(R.fillTeams(p, 2), [{ id: 'p3', team: 2 }]);
});

/** Applies a patch as the database would. */
function apply(snap, patch) {
  const s = structuredClone(snap);
  Object.assign(s.game, patch.game);
  if (patch.new_round) { s.round = { id: 'r' + s.game.round_no, options: patch.new_round.options }; s.question = Q; s.answers = []; s.votes = []; }
  if (patch.round) Object.assign(s.round, patch.round);
  for (const c of patch.players || []) Object.assign(s.players.find((p) => p.id === c.id), c);
  return s;
}

test('a whole question, and nothing secret leaks before the reveal', () => {
  const now = Date.now();
  let s = { game: { code: 'TEST', stage: 'lobby', version: 1, game_no: 1, round_no: 0, stage_at: new Date(now).toISOString(), settings: {}, host_id: 'p0', paused: false }, players: people(4), round: null, question: null, answers: [], votes: [], categories: [] };
  assert.equal(S.startProblem(s), null);
  s = apply(s, S.openQuestion(s, Q, now));
  assert.equal(S.isDue(s, now), false);
  const leaks = (v) => /teapot|secret fact|kind|author|token/i.test(JSON.stringify(v));
  s.players.forEach((p) => { p.token = 'tok'; });
  assert.ok(!leaks(S.tvView(s, now)) && !leaks(S.playerView(s, s.players[1], now)));
  s.answers = s.players.map((p) => ({ player_id: p.id, text: 'LIE BY ' + p.id.toUpperCase() }));
  assert.ok(!JSON.stringify(S.tvView(s, now)).includes('LIE BY'));
  assert.equal(S.isDue(s, now), true);
  s = apply(s, S.closeWriting(s, now));
  const tv = S.tvView(s, now); const phone = S.playerView(s, s.players[1], now);
  assert.equal(tv.options.length, 5); assert.equal(phone.options.length, 4);
  assert.ok(!phone.options.some((o) => o.text === 'LIE BY P1'));
  assert.ok(!/"kind"|author|secret fact|"tok"/i.test(JSON.stringify([tv, phone])));
  const truth = s.round.options.find((o) => o.kind === 'truth').key;
  const lie0 = s.round.options.find((o) => o.authors.includes('p0')).key;
  s.votes = [{ player_id: 'p0', option_key: truth }, { player_id: 'p1', option_key: lie0 }];
  assert.equal(S.isDue(s, now), false);
  assert.equal(S.isDue(s, now + 40000), true);
  s = apply(s, S.closeVoting(s, now));
  const after = S.playerView(s, s.players[0], now);
  assert.equal(after.me.score, 1500); assert.deepEqual(after.reveal.steps, [lie0]);
  assert.ok(!JSON.stringify(after).includes('"tok"'));
  s = apply(s, S.playAgain(s, now));
  assert.ok(s.players.every((p) => p.truth_score === 0 && p.turns === 0));
});

test('quick quiz: no writing, sample answers only, nothing leaks, no fooling points', () => {
  const now = Date.now();
  let s = { game: { code: 'TEST', stage: 'lobby', version: 1, game_no: 1, round_no: 0, stage_at: new Date(now).toISOString(), settings: { mode: 'quick', teams: 2, questions: 2 }, host_id: 'p0', paused: false }, players: people(4, (i) => (i % 2) + 1), round: null, question: null, answers: [], votes: [], categories: [] };
  assert.deepEqual(S.playerView(s, s.players[0], now).evenCounts, []);
  s = apply(s, S.openQuestion(s, Q, now));
  assert.equal(s.game.stage, 'vote');
  assert.equal(Date.parse(s.game.deadline), now + 30000 + S.timeline(S.settingsOf(s), 'vote', Q.text, []).start);
  const views = [S.tvView(s, now), S.playerView(s, s.players[1], now)];
  for (const v of views) assert.equal(v.options.length, 5);
  assert.ok(!/"kind"|author|secret fact/i.test(JSON.stringify(views)));
  const key = (kind) => s.round.options.find((o) => o.kind === kind).key;
  s.votes = s.players.map((p, i) => ({ player_id: p.id, option_key: i ? key('sample') : key('truth') }));
  assert.equal(S.isDue(s, now), true);
  s = apply(s, S.closeVoting(s, now));
  assert.deepEqual(s.players.map((p) => p.truth_score + p.fool_score), [1000, 0, 0, 0]);
  assert.deepEqual(s.round.result.steps, []);
  s = apply(s, S.openQuestion({ ...s, game: { ...s.game, stage: 'scores' } }, Q, now));
  assert.equal(s.game.stage, 'vote'); assert.equal(s.game.round_no, 2);
});

test('Bluff has shorter timers than Quick quiz, which keeps its own', () => {
  const now = Date.now();
  const game = (mode, x) => ({
    game: { stage: 'lobby', round_no: 0, settings: { mode, teleprinter: false, ...x }, host_id: 'p0' }, players: people(3), question: Q, answers: [], votes: [],
  });
  const left = (patch) => (Date.parse(patch.game.deadline) - now) / 1000;
  assert.equal(left(S.openQuestion(game('bluff'), Q, now)), 45);
  assert.equal(left(S.closeWriting(game('bluff'), now)), 20);
  assert.equal(left(S.openQuestion(game('quick', { voteSecs: 60 }), Q, now)), 30);
  assert.equal(R.mergeSettings({}, { quickSecs: 45 }, true).quickSecs, 45);
});

test('the warning before time runs out is 5 to 15 seconds, and can change during a game', () => {
  assert.equal(R.DEFAULT_SETTINGS.warnSecs, 5);
  assert.equal(R.mergeSettings({}, { warnSecs: 15 }, true).warnSecs, 15);
  for (const warnSecs of [0, 4, 16, 'x']) assert.equal(R.mergeSettings({}, { warnSecs }).warnSecs, 5);
});

test('settings: only known modes, and not during a game', () => {
  assert.equal(R.mergeSettings({}, { mode: 'quick' }).mode, 'quick');
  assert.equal(R.mergeSettings({}, { mode: 'other' }).mode, 'bluff');
  assert.equal(R.mergeSettings({}, { mode: 'quick' }, true).mode, 'bluff');
});

test('pause keeps the time left and stops the stage ending', () => {
  const now = Date.now();
  const s = { game: { stage: 'write', deadline: new Date(now + 20000).toISOString(), paused: false }, players: people(1), answers: [{ player_id: 'p0' }], votes: [] };
  const p = apply(s, S.pausePatch(s, now));
  assert.equal(S.isDue(p, now + 99999), false);
  assert.equal(Date.parse(apply(p, S.resumePatch(p, now + 60000)).game.deadline), now + 80000);
});
