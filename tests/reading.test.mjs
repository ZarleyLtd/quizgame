import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../supabase/functions/_shared/rules.mjs';
import * as S from '../supabase/functions/_shared/stages.mjs';

const now = Date.now();
const people = [0, 1, 2].map((i) => ({ id: 'p' + i, name: 'P' + i, team: null, shown: 0, turns: 0, truth_score: 0, fool_score: 0, connected: i === 0, left_at: null }));
const Q = { id: 'q', text: 'The test ____ is what?', answer: 'Purple Teapot', accepted: [], samples: ['Red kettle', 'Green mug', 'Blue spoon', 'Old boot'], category: 'Test' };
const snap = (stage, settings, options) => ({
  game: { code: 'TEST', stage, version: 1, game_no: 1, round_no: 1, stage_at: new Date(now).toISOString(), settings, host_id: 'p0', paused: false },
  players: people, round: { options }, question: Q, answers: [], votes: [], categories: [],
});

test('the timer starts after the reading, and is unchanged when nothing is read', () => {
  const start = (settings) => Date.parse(S.openQuestion(snap('lobby', settings), Q, now).game.deadline) - now;
  assert.equal(start({}), 60000);
  assert.ok(start({ read: 'tv' }) > 65000);
  assert.ok(start({ read: 'phone', mode: 'quick' }) > start({ read: 'phone' }) - 30000 + 1000, 'quick quiz reads the answers too');
  assert.equal(S.openQuestion(snap('lobby', { read: 'tv', writeSecs: 0 }), Q, now).game.deadline, null);
});

test('only the chosen screen reads, and nothing gives the truth away', () => {
  const options = S.openQuestion(snap('lobby', { mode: 'quick' }), Q, now).new_round.options;
  const vote = (read) => snap('vote', { read }, options);
  assert.equal(S.tvView(vote('off'), now).speech, undefined);
  assert.equal(S.tvView(vote('phone'), now).speech, undefined);
  assert.equal(S.playerView(vote('phone'), people[1], now).speech, undefined, 'only the host');
  const read = S.playerView(vote('phone'), people[0], now).speech;
  assert.deepEqual(read, options.map((o) => o.text.toLowerCase()), 'same order as the TV');
  assert.deepEqual(S.tvView(snap('write', { read: 'tv' }), now).speech, ['The test  blank  is what?']);
});

test('sound and reading can change during a game', () => {
  const s = R.mergeSettings({}, { sound: false, read: 'phone' }, true);
  assert.equal(s.sound, false);
  assert.equal(s.read, 'phone');
  assert.equal(R.mergeSettings(s, { read: 'radio' }).read, 'phone');
});
