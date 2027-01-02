import test from 'node:test';
import assert from 'node:assert/strict';
import * as R from '../supabase/functions/_shared/rules.mjs';
import * as S from '../supabase/functions/_shared/stages.mjs';

R.VOICES.phrases = R.VOICES.reading = true; // switched off in the game for now, but still tested
const now = Date.now();
const people = [0, 1, 2].map((i) => ({ id: 'p' + i, name: 'P' + i, team: null, shown: 0, turns: 0, truth_score: 0, fool_score: 0, connected: i === 0, left_at: null }));
const Q = { id: 'q', text: 'The test ____ is what?', answer: 'Purple Teapot', accepted: [], samples: ['Red kettle', 'Green mug', 'Blue spoon', 'Old boot'], category: 'Test' };
const snap = (stage, settings, options) => ({
  game: { code: 'TEST', stage, version: 1, game_no: 1, round_no: 1, stage_at: new Date(now).toISOString(), settings, host_id: 'p0', paused: false },
  players: people, round: { options }, question: Q, answers: [], votes: [], categories: [],
});

test('the timer starts once the question has been asked', () => {
  const plain = { phrases: false, teleprinter: false };
  const start = (settings) => Date.parse(S.openQuestion(snap('lobby', settings), Q, now).game.deadline) - now;
  assert.equal(start(plain), 45000, 'no wait when the extras are off');
  assert.equal(start({ ...plain, teleprinter: true }), 45000 + 65 * Q.text.length);
  assert.equal(start({ phrases: true }), 45000 + S.PHRASE_MS + 65 * Q.text.length);
  assert.ok(start({ read: 'tv' }) > start({}), 'reading takes longer than typing');
  assert.equal(S.openQuestion(snap('lobby', { read: 'tv', writeSecs: 0 }), Q, now).game.deadline, null);
});

test('answers follow the question after a pause, then the timer starts', () => {
  const options = [{ text: 'ONE' }, { text: 'TWO' }];
  const at = (settings, stage) => S.timeline({ ...R.DEFAULT_SETTINGS, ...settings }, stage, 'x'.repeat(100), options);
  assert.deepEqual(at({}, 'vote'), { question: 0, answers: 1800, start: 1800 }, 'bluff: the question has been seen');
  assert.deepEqual(at({ mode: 'quick', phrases: true }, 'vote'), { question: 2600, answers: 10900, start: 10900 });
  assert.ok(at({ read: 'phone' }, 'vote').start > 1800, 'time to read the answers');
  assert.deepEqual(at({ phrases: false, teleprinter: false }, 'vote'), { question: 0, answers: 0, start: 0 });
});

test('only the chosen screen reads, and nothing gives the truth away', () => {
  const options = S.openQuestion(snap('lobby', { mode: 'quick' }), Q, now).new_round.options;
  const vote = (read) => snap('vote', { read }, options);
  assert.equal(S.tvView(vote('off'), now).speech, undefined);
  assert.equal(S.tvView(vote('phone'), now).speech, undefined);
  assert.equal(S.playerView(vote('phone'), people[1], now).speech, undefined, 'only the host');
  const read = S.playerView(vote('phone'), people[0], now).speech;
  assert.deepEqual(read.answers, options.map((o) => o.text.toLowerCase()), 'same order as the TV');
  assert.deepEqual(S.tvView(snap('write', { read: 'tv' }), now).speech, { question: ['The test  blank  is what?'], answers: null });
});

test('sound and reading can change during a game', () => {
  const s = R.mergeSettings({}, { sound: false, phrases: false, teleprinter: false, read: 'phone' }, true);
  assert.deepEqual([s.sound, s.phrases, s.teleprinter], [false, false, false]);
  assert.equal(s.read, 'phone');
  assert.equal(R.mergeSettings(s, { read: 'radio' }).read, 'phone');
});

test('phones wait for the TV to add up the final scores', () => {
  assert.equal(S.playerView(snap('final', {}, []), people[1], now).winnerAt, now + 5000);
  assert.equal(S.playerView(snap('lobby', {}, []), people[1], now).winnerAt, undefined);
});

test('no voices, whatever a game has saved, while they are switched off', () => {
  R.VOICES.phrases = R.VOICES.reading = false;
  const s = snap('lobby', { phrases: true, read: 'tv' });
  assert.deepEqual([S.settingsOf(s).phrases, S.settingsOf(s).read], [false, 'off']);
  assert.equal(Date.parse(S.openQuestion(s, Q, now).game.deadline) - now, 45000 + 65 * Q.text.length, 'no wait for a voice');
  assert.equal(S.tvView(snap('write', { read: 'tv' }), now).speech, undefined);
});

test('screens get the picture link kept with the round', () => {
  assert.equal(S.openQuestion(snap('lobby', {}), { ...Q, pictureUrl: 'https://x/1.jpg' }, now).new_round.picture_url, 'https://x/1.jpg');
  const s = snap('write', {});
  s.round.picture_url = 'https://x/1.jpg';
  assert.equal(S.tvView(s, now).question.picture, 'https://x/1.jpg');
  assert.equal(S.playerView(s, people[1], now).question.picture, 'https://x/1.jpg');
});

test('a question\'s sound plays after the question, and the timer waits for it', () => {
  const url = 'https://x/11111111-1111-1111-1111-111111111111_3000.wav?token=a';
  const at = (settings, stage) => S.timeline({ ...R.DEFAULT_SETTINGS, ...settings }, stage, 'x'.repeat(100), [], 3000);
  assert.deepEqual(at({}, 'write'), { question: 0, sound: 6900, answers: 10300, start: 10300 });
  assert.deepEqual(at({ mode: 'quick' }, 'vote'), { question: 0, sound: 6900, answers: 12100, start: 12100 });
  assert.equal(at({}, 'vote').sound, undefined, 'bluff: it has been heard');
  assert.equal(at({ teleprinter: false }, 'write').sound, 2400, 'time to fetch it');
  const opened = S.openQuestion(snap('lobby', {}), { ...Q, picture: url, pictureUrl: url }, now);
  const s = snap('write', {});
  s.round.picture_url = url;
  const view = S.tvView(s, now);
  assert.equal(Date.parse(opened.game.deadline), view.startAt + 45000);
  assert.deepEqual([view.question.sound, view.question.picture, view.replayAt], [url, null, null]);
});

test('playing a sound again keeps the results of the question', () => {
  const s = snap('reveal', {});
  assert.equal(S.replayPatch(s, now), null, 'no sound');
  s.round = { ...s.round, picture_url: 'https://x/a_3000.wav', result: { steps: [], gains: {} } };
  assert.deepEqual(S.replayPatch(s, 5), { round: { result: { steps: [], gains: {}, replay: 5 } } });
  assert.equal(S.replayPatch({ ...s, game: { ...s.game, stage: 'scores' } }, 5), null);
});
