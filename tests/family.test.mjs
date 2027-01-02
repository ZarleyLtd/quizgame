import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../supabase/functions/_shared/rules.mjs';
import * as S from '../supabase/functions/_shared/stages.mjs';
import { checkQuestion } from '../supabase/functions/_shared/submissions.mjs';

const settings = (x = {}) => ({ ...R.DEFAULT_SETTINGS, ...x });
const people = (n, team = () => null) => Array.from({ length: n }, (_, i) => ({
  id: 'p' + i, name: 'P' + i, team: team(i), shown: 0, turns: 0, truth_score: 0, fool_score: 0, connected: i === 0, left_at: null, setter_id: null,
}));
// Made-up question: real ones never go in this repo.
const Q = { id: 'q', text: 'Test question?', answer: 'Purple Teapot', accepted: [], samples: ['Red kettle', 'Green mug', 'Blue spoon', 'Old boot'], category: 'Family', setter_id: 's1', setter_name: 'Setter Sue' };
const lies = (players) => players.map((p) => ({ player_id: p.id, text: 'LIE ' + String.fromCharCode(65 + (+p.id.slice(1) % 26)).repeat(4 + Math.floor(+p.id.slice(1) / 26)) }));

test('a setter who is playing always has wrong answers shown, and the TV never has more than twelve', () => {
  for (const n of [2, 4, 8, 10, 11, 12, 14]) {
    const p = people(n);
    const o = R.buildOptions(Q, lies(p.slice(1)), p, settings(), Math.random, true);
    assert.ok(o.filter((x) => x.kind === 'sample').length >= 1, n + ' players');
    assert.ok(o.length >= 5 && o.length <= 12, n + ' players: ' + o.length);
  }
  for (const teams of [2, 3, 4, 5, 6]) {
    for (const shown of [0, 8, 11]) {
      const p = people(30, (i) => (i % teams) + 1);
      const o = R.buildOptions(Q, lies(p.slice(1)), p, settings({ teams, shown }), Math.random, true);
      assert.ok(o.some((x) => x.kind === 'sample') && o.length <= 12, teams + ' teams: ' + o.length);
    }
  }
  const p = people(8);
  assert.equal(R.buildOptions(Q, lies(p), p, settings()).filter((x) => x.kind === 'sample').length, 0);
});

test('playing individually, the setter gets the average of the others if that is higher', () => {
  const p = people(5);
  const o = [{ key: 'A', kind: 'truth', authors: [] }, { key: 'B', kind: 'sample', authors: [] }];
  const vote = (...keys) => keys.map((k, i) => ({ player_id: 'p' + (i + 1), option_key: k }));
  const gain = (v, x, final = false) => R.scoreRound(o, v, p, settings(x), final, 'p0').gains.p0;
  assert.deepEqual(gain(vote('A', 'A', 'A', 'B')), { truth: 0, fool: 750, average: true });
  assert.equal(gain(vote('A', 'A', 'A', 'B'), {}, true).fool, 1500);
  assert.deepEqual(gain(vote('B', 'B', 'B', 'A')), { truth: 0, fool: 750 });
  assert.equal(gain([]).fool, 0);
  const t = people(5, (i) => (i % 2) + 1);
  assert.equal(R.scoreRound(o, vote('A', 'A', 'A', 'A'), t, settings({ teams: 2 }), false, 'p0').gains.p0.fool, 0);
});

test('nobody sits out more than a quarter of the questions', () => {
  for (const [questions, limit] of [[1, 1], [3, 1], [8, 2], [11, 2], [12, 3], [20, 5]]) assert.equal(R.sitOutLimit({ questions }), limit);
});

test('the setter gets half points for each person fooled, and can never vote or be fooled', () => {
  const p = people(4);
  const o = [{ key: 'A', kind: 'truth', authors: [] }, { key: 'B', kind: 'sample', authors: [] }];
  const v = ['p0', 'p1', 'p2'].map((id) => ({ player_id: id, option_key: 'B' })).concat({ player_id: 'p3', option_key: 'A' });
  const { gains, options } = R.scoreRound(o, v, p, settings(), false, 'p0');
  assert.deepEqual(gains.p0, { truth: 0, fool: 500 });
  assert.deepEqual(options[1].voters, ['p1', 'p2']);
  assert.equal(R.scoreRound(o, v, p, settings(), true, 'p0').gains.p0.fool, 1000);
  assert.equal(R.scoreRound(o, v, p, settings(), false).gains.p0.fool, 0);
});

test('fooling a teammate with your own question scores nothing', () => {
  const p = people(4, (i) => (i < 2 ? 1 : 2));
  const o = [{ key: 'A', kind: 'truth', authors: [] }, { key: 'B', kind: 'sample', authors: [] }];
  const v = ['p1', 'p2'].map((id) => ({ player_id: id, option_key: 'B' }));
  assert.equal(R.scoreRound(o, v, p, settings({ teams: 2 }), false, 'p0').gains.p0.fool, 250);
});

const snapshot = (mode) => {
  const players = people(4);
  players[1].setter_id = 's1';
  return {
    game: { code: 'TEST', stage: 'write', version: 1, game_no: 1, round_no: 1, stage_at: new Date().toISOString(), settings: { mode, source: 'family' }, host_id: 'p0', paused: false },
    players, round: { id: 'r' }, question: Q, answers: [], votes: [], categories: [],
    family: { id: 'f', name: 'Testers', left: 3, setters: [{ id: 's1', name: 'Setter Sue' }, { id: 's2', name: 'Bob' }] },
  };
};

test('nobody waits for the setter, who is told they are sitting out and shown nothing secret', () => {
  const now = Date.now();
  const s = snapshot('bluff');
  assert.equal(S.setterOf(s), 'p1');
  assert.equal(S.progress(s).expected, 3);
  s.answers = lies([s.players[0], s.players[2], s.players[3]]);
  assert.equal(S.isDue(s, now), true);
  const patch = S.closeWriting(s, now);
  s.round.options = patch.round.options; s.game.stage = 'vote';
  const mine = S.playerView(s, s.players[1], now); const other = S.playerView(s, s.players[2], now); const tv = S.tvView(s, now);
  assert.equal(mine.sittingOut, 'p1'); assert.equal(mine.options, undefined);
  assert.equal(other.options.length, s.round.options.length - 1);
  assert.equal(tv.question.setBy, 'Setter Sue');
  assert.ok(!/teapot"?,?"?kind|"kind"|author/i.test(JSON.stringify([mine, other, tv])));
  const sample = s.round.options.find((o) => o.kind === 'sample').key;
  s.votes = ['p0', 'p2', 'p3'].map((id) => ({ player_id: id, option_key: sample }));
  assert.equal(S.isDue(s, now), true);
  const end = S.closeVoting(s, now);
  assert.equal(end.players.find((p) => p.id === 'p1').fool_score, 750);
  assert.equal(end.players.find((p) => p.id === 'p1').turns, 0);
  assert.equal(end.players.find((p) => p.id === 'p0').turns, 1);
  assert.equal(end.round.result.setter, 'p1');
});

test('a setter who has left, or is not playing, holds nothing up', () => {
  const s = snapshot('bluff');
  s.players[1].left_at = new Date().toISOString();
  assert.equal(S.setterOf(s), null);
  assert.equal(S.progress(s).expected, 3);
});

test('each phone sees which setter names other people have chosen', () => {
  const s = snapshot('bluff'); s.game.stage = 'lobby';
  const taken = (i) => S.playerView(s, s.players[i], Date.now()).family.setters[0].takenBy;
  assert.equal(taken(0), 'P1'); assert.equal(taken(1), null);
});

test('settings: reports can change during a game, the question source cannot', () => {
  const s = R.mergeSettings({}, { reports: false, source: 'family' }, true);
  assert.equal(s.reports, false); assert.equal(s.source, 'library');
  assert.equal(R.mergeSettings({}, { source: 'family' }).source, 'family');
  assert.equal(R.mergeSettings({}, { source: 'x' }).source, 'library');
});

test('submitted questions are checked and tidied', () => {
  const good = { text: ' What  did Test find? ', answer: 'A shoe', accepted: ['', 'shoe'], samples: ['a hat', 'a cat', ' ', 'a bat'], fact: '' };
  const { question } = checkQuestion(good);
  assert.equal(question.text, 'What did Test find?'); assert.equal(question.fact, null);
  assert.deepEqual(question.samples, ['a hat', 'a cat', 'a bat']); assert.deepEqual(question.accepted, ['shoe']);
  const bad = (x) => checkQuestion({ ...good, ...x }).problem;
  assert.match(bad({ text: '' }), /question first/); assert.match(bad({ answer: '!' }), /real answer/);
  assert.match(bad({ samples: ['a', 'b'] }), /at least 3/); assert.match(bad({ samples: ['the shoe', 'x', 'y'] }), /too close/);
  assert.match(bad({ samples: ['a hat', 'HAT', 'y'] }), /same/); assert.match(bad({ text: 'x'.repeat(121) }), /under 120/);
  assert.match(bad({ samples: ['x'.repeat(61), 'b', 'c'] }), /under 60/); assert.ok(checkQuestion(null).problem);
});
