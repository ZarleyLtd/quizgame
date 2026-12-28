import test from 'node:test';
import assert from 'node:assert/strict';
import * as A from '../supabase/functions/_shared/accounts.mjs';
import * as S from '../supabase/functions/_shared/stages.mjs';

const player = (id, connected, extra = {}) => ({ id, name: id, connected, left_at: null, team: null, turns: 0, truth_score: 0, fool_score: 0, ...extra });
const snap = (host, players) => ({
  game: { code: 'TEST', stage: 'lobby', version: 1, game_no: 1, round_no: 0, stage_at: new Date().toISOString(), settings: {}, host_id: host, paused: false },
  players, round: null, question: null, answers: [], votes: [], categories: [],
});

test('only a connected player can be the host', () => {
  assert.equal(S.hostOf(snap('a', [player('a', true), player('b', false)])), 'a');
  assert.equal(S.hostOf(snap('a', [player('a', false), player('b', true)])), null, 'the host signed out');
  assert.equal(S.hostOf(snap('a', [player('a', true, { left_at: 'x' }), player('b', true)])), null, 'the host left');
  assert.equal(S.hostOf(snap(null, [player('a', false)])), null);
});

test('screens show no host once the host has signed out', () => {
  const s = snap('a', [player('a', false), player('b', false)]);
  assert.ok(S.tvView(s, 0).players.every((p) => !p.isHost));
  const mine = S.playerView(s, s.players[0], 0);
  assert.equal(mine.me.isHost, false);
  assert.equal(mine.categories, undefined, 'no host settings either');
});

test('a host who leaves hands over only to someone connected', () => {
  const now = Date.now();
  assert.equal(S.leaving(snap('a', [player('a', true), player('b', false), player('c', true)]), 'a', now).game.host_id, 'c');
  assert.equal(S.leaving(snap('a', [player('a', true), player('b', false)]), 'a', now).game.host_id, null);
  assert.equal(S.leaving(snap('a', [player('a', true), player('b', true)]), 'b', now).game, undefined);
});

test('nicknames, codes and passwords are checked', () => {
  assert.equal(A.cleanNickname('  John1 '), 'john1');
  for (const ok of ['abc', 'john1', 'a'.repeat(20)]) assert.equal(A.nicknameProblem(ok), null);
  for (const bad of ['ab', 'a b c', 'jo-hn', 'a'.repeat(21), '']) assert.ok(A.nicknameProblem(bad), bad);
  assert.equal(A.cleanCode('abcd-2345 '), 'ABCD2345');
  assert.equal(A.passwordProblem('12345678'), null);
  for (const bad of ['1234567', undefined, 'é'.repeat(37)]) assert.ok(A.passwordProblem(bad));
});
