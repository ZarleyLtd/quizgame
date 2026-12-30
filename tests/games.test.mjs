import test from 'node:test';
import assert from 'node:assert/strict';
import { gamesList } from '../supabase/functions/_shared/games.mjs';

const now = Date.parse('2026-01-01T20:00:00Z');
const ago = (minutes) => new Date(now - minutes * 60000).toISOString();
const player = (id, team, truth, extra) => ({ id, name: id.toUpperCase(), team, truth_score: truth, fool_score: 0, turns: 2, left_at: null, account_id: null, ...extra });
const record = (x) => ({ code: 'TEST', game_no: 1, stage: 'scores', round_no: 2, settings: { questions: 5 }, quiz: null, host_id: 'a', started_at: ago(60), updated_at: ago(5),
  players: [player('a', 1, 1000, { account_id: 'acc' }), player('b', 2, 2000)], ...x });
const list = (open, past = []) => gamesList({ open, past, nicknames: { acc: 'anna' } }, now);

test('games are current, completed or partial', () => {
  const status = (open, past) => list(open, past).map((g) => g.status);
  assert.deepEqual(status([record()]), ['current']);
  assert.deepEqual(status([record({ updated_at: ago(121) })]), ['partial'], 'abandoned');
  assert.deepEqual(status([record({ stage: 'lobby', started_at: null })]), ['current']);
  assert.deepEqual(status([record({ stage: 'lobby', updated_at: ago(121) })]), [], 'nobody is waiting any more');
  const over = { stage: 'final', updated_at: ago(500), ended_at: ago(500) };
  assert.deepEqual(status([], [record({ ...over, completed: true }), record({ ...over, completed: false })]), ['completed', 'partial']);
});

test('players and scores, with those who left', () => {
  const people = [player('a', 1, 1000, { account_id: 'acc' }), player('b', 2, 2000), player('c', 2, 500, { left_at: ago(10) }), player('d', 2, 0, { left_at: ago(90) })];
  const [g] = list([record({ players: people })]);
  assert.deepEqual(g.players.map((p) => [p.rank, p.name, p.score, p.left]), [[1, 'B', 2000, false], [2, 'A', 1000, false], [3, 'C', 500, true]]);
  assert.deepEqual(g.host, { name: 'A', account: 'anna' }); assert.deepEqual([g.at, g.of], [2, 5]);
  const [t] = list([record({ settings: { teams: 3 } })]);
  assert.deepEqual(t.teams.map((x) => [x.rank, x.team, x.score]), [[1, 2, 2000], [2, 1, 1000]], 'no empty teams');
});

test('a quizmaster is not a player, and teams share a score', () => {
  const quiz = { round: 2, scores: { 1: { b: 3, t2: 4 }, 2: { b: 1, t2: 2 } } };
  const [g] = list([record({ settings: { mode: 'master', rounds: 4 }, quiz })]);
  assert.deepEqual(g.players.map((p) => [p.name, p.score]), [['B', 4]]); assert.deepEqual([g.at, g.of], [2, 4]);
  const [t] = list([record({ settings: { mode: 'master', teams: 2 }, quiz })]);
  assert.deepEqual(t.teams, [{ team: 2, score: 6, rank: 1 }]); assert.equal(t.players[0].score, null);
});
