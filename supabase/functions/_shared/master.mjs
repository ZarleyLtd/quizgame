/**
 * QuizMaster mode: rounds of questions with typed answers, run and marked by a host who doesn't play. Pure functions
 * over the snapshot from quizgame.load_game, whose `sheet` is one round's questions and everyone's answers to them.
 * Stages: lobby → (quiz → check → answers → scores) × rounds → final.
 * game.quiz: { round, count, shown, at, fresh, timeUp, closing, short, skipped, checked: [round], scores: { round: { entrant: n } } }
 *   shown = questions asked so far, at = the one on the TV (0 = the round's title), fresh = it hasn't been on before,
 *   timeUp = the last question's timer has run out, and the quizmaster has yet to complete the round,
 *   closing = the final countdown is on, after which the round is completed.
 * An entrant is a player's id, or in team play "t" and the team's number: a team shares one answer sheet.
 */
import { answerKey, fillTeams, isTooClose } from './rules.mjs';
import { hasKeyWords } from './keywords.mjs';
import * as S from './stages.mjs';
import { clipMs } from './submissions.mjs';

export const FAMILY = '*family';
const REVEAL_MS = 2500; // the question is on the TV this long before its answer
const TEAM_NAMES = ['', 'Red', 'Blue', 'Green', 'Orange', 'Purple', 'Pink'];
const iso = (ms) => new Date(ms).toISOString();

export const isMaster = (snap) => S.settingsOf(snap).mode === 'master';

/** Everyone but the quizmaster, who stays out of it even while their phone is disconnected from its account. */
export function contestants(snap) {
  return S.present(snap).filter((p) => p.id !== snap.game.host_id);
}

export function entrantOf(snap, player) {
  return S.settingsOf(snap).teams ? 't' + player.team : player.id;
}

/** The players or teams taking part: [{ id, name, team }]. */
export function entrants(snap) {
  const { teams } = S.settingsOf(snap);
  const people = contestants(snap);
  if (!teams) return people.map((p) => ({ id: p.id, name: p.name, team: null }));
  return TEAM_NAMES.map((name, team) => ({ id: 't' + team, name, team }))
    .filter((t) => t.team && t.team <= teams && people.some((p) => p.team === t.team));
}

/* ---------- Marking ---------- */

const NUMBERS = 'ZERO ONE TWO THREE FOUR FIVE SIX SEVEN EIGHT NINE TEN ELEVEN TWELVE'.split(' ');
const digits = (text) => String(text ?? '').replace(/[a-z]+/gi, (w) => {
  const n = NUMBERS.indexOf(w.toUpperCase());
  return n < 0 ? w : String(n);
});

/** Answers with the same key are the same answer, so they are always marked the same. '' = no answer. */
export function markKey(text) {
  return answerKey(digits(text)) || String(text ?? '').trim();
}

/**
 * How one answer stands: `ok`, and `look` if the quizmaster hasn't seen it. The app decides until the quizmaster
 * does. The real answer itself needs no look.
 */
export function judge(row, text) {
  const key = markKey(text);
  const marks = row.result?.marks || {};
  const real = [row.question.answer, ...(row.question.accepted || [])];
  if (Object.hasOwn(marks, key)) return { ok: marks[key], look: false };
  if (real.some((r) => markKey(r) === key)) return { ok: true, look: false };
  const close = isTooClose(digits(text), { answer: digits(real[0]), accepted: real.slice(1).map(digits) });
  return { ok: close || real.some((r) => hasKeyWords(digits(text), digits(r))), look: true };
}

/** One question's answers for the quizmaster, with identical ones together. Their order never depends on the marks, so that a tap moves nothing. */
function marking(row, people) {
  const groups = new Map();
  const missing = [];
  for (const e of people) {
    const text = row.answers.find((a) => a.entrant === e.id)?.text;
    if (!text) { missing.push(e.name); continue; }
    const key = markKey(text);
    if (!groups.has(key)) groups.set(key, { key, text, names: [], ...judge(row, text) });
    groups.get(key).names.push(e.name);
  }
  const answers = [...groups.values()];
  const look = answers.filter((a) => a.look).length;
  return { answers, missing, look, changed: look > 0 && !!row.result?.checked, checked: !!row.result?.checked };
}

/** { entrant: number right } for the round in the sheet. */
export function scoreSheet(sheet) {
  const scores = {};
  for (const row of sheet) {
    for (const a of row.answers) if (a.text && judge(row, a.text).ok) scores[a.entrant] = (scores[a.entrant] || 0) + 1;
  }
  return scores;
}

function rescored(snap, sheet, round) {
  const quiz = snap.game.quiz;
  return quiz.checked.includes(round) ? { ...quiz, scores: { ...quiz.scores, [round]: scoreSheet(sheet) } } : quiz;
}

/** Marks one answer right or wrong, for everyone who gave it. */
export function markPatch(snap, { id, key, ok }) {
  const row = snap.sheet.find((r) => r.id === id);
  if (!row || typeof key !== 'string' || !row.answers.some((a) => a.text && markKey(a.text) === key)) return null;
  const result = { ...row.result, marks: { ...row.result?.marks, [key]: ok === true } };
  const sheet = snap.sheet.map((r) => (r === row ? { ...r, result } : r));
  return { sheet: [{ id, result }], game: { quiz: rescored(snap, sheet, row.quiz_round) } };
}

/** Accepts the marks on the answers the quizmaster was looking at: { questionId: [key] }. Later answers aren't included. */
function accept(snap, seen) {
  return snap.sheet.filter((r) => Array.isArray(seen?.[r.id])).map((row) => {
    const marks = { ...row.result?.marks };
    for (const a of row.answers) {
      const key = markKey(a.text);
      if (a.text && seen[row.id].includes(key)) marks[key] = judge(row, a.text).ok;
    }
    return { id: row.id, result: { ...row.result, marks, checked: true } };
  });
}

export function seenPatch(snap, seen) {
  const sheet = accept(snap, seen);
  return sheet.length ? { sheet } : null;
}

/* ---------- Moving on ---------- */

export function startProblem(snap) {
  const people = contestants(snap);
  if (!people.length) return 'Someone else needs to join. The quizmaster doesn\'t play';
  const { teams } = S.settingsOf(snap);
  if (!teams) return null;
  const changes = new Map(fillTeams(people, teams).map((c) => [c.id, c.team]));
  return new Set(people.map((p) => changes.get(p.id) || p.team)).size < teams ? 'Every team needs at least one player' : null;
}

/** What to ask the database for: the category chosen for a round, and what to avoid. */
export function wanted(snap, round, count) {
  const category = S.settingsOf(snap).roundCategories[round - 1] || '';
  return {
    game_id: snap.game.id, count, quizmaster: snap.game.host_id, sit_out_limit: 0, skip: snap.game.quiz?.skipped || [],
    // No library question has this category, so only the family's own are left.
    categories: category ? [category] : [], source: category === FAMILY ? 'family' : 'library',
  };
}

export function categoryName(snap, round) {
  const category = S.settingsOf(snap).roundCategories[round - 1] || '';
  return category === FAMILY ? (snap.family?.name || 'Family') + ' questions' : category || 'Mixed';
}

/** Puts a round's title on the TV. `questions` have been picked but nobody except the quizmaster can see them. */
export function openRound(snap, round, questions, now) {
  const { teams, perRound } = S.settingsOf(snap);
  const old = snap.game.quiz;
  return {
    game: {
      ...S.toStage('quiz', now).game, round_no: round * 100, clear_round: true,
      quiz: {
        round, count: questions.length, short: questions.length < perRound, shown: 0, at: 0, fresh: false,
        category: categoryName(snap, round), skipped: old?.skipped || [], checked: old?.checked || [], scores: old?.scores || {},
      },
    },
    new_sheet: questions.map((q, i) => ({ question_id: q.id, quiz_round: round, round_no: round * 100 + i + 1, picture_url: q.pictureUrl || null })),
    players: snap.game.stage === 'lobby' && teams ? fillTeams(contestants(snap), teams) : [],
  };
}

/** Shows the next question on the TV and starts its timer, or shows an earlier one again, which pauses the timer. */
export function showPatch(snap, to, now) {
  const { quiz } = snap.game;
  const row = snap.sheet[to - 1];
  if (snap.game.stage !== 'quiz' || quiz.closing || !row || to > quiz.shown + 1 || to === quiz.at) return null;
  const fresh = to > quiz.shown;
  const settings = S.settingsOf(snap);
  const timer = fresh
    ? S.timed(settings.quizSecs, now, S.timeline(settings, 'write', row.question.text, null, clipMs(row.picture_url)).start)
    : snap.game.deadline ? S.pausePatch(snap, now).game : {};
  return {
    game: {
      ...timer,
      stage_at: iso(now), round_id: row.id, round_no: quiz.round * 100 + to,
      quiz: { ...quiz, at: to, fresh, shown: Math.max(quiz.shown, to) },
    },
    ...(fresh ? { used: row.question_id } : {}),
  };
}

/** Has the timer run out? */
export function isDue(snap, now) {
  const { stage, paused, deadline } = snap.game;
  return stage === 'quiz' && !paused && !!deadline && now >= Date.parse(deadline) + S.GRACE_MS;
}

/** Asks the next question. After the last one the round stays open, because completing it locks the answers: the quizmaster does that, or starts the final countdown. */
export function timeUp(snap, now) {
  const { quiz } = snap.game;
  if (quiz.closing) return completePatch(snap, now);
  return quiz.shown < snap.sheet.length ? showPatch(snap, quiz.shown + 1, now)
    : { game: { deadline: null, quiz: { ...quiz, timeUp: true } } };
}

/** Starts the final countdown, once every question has been asked, or stops it if `secs` is 0. The answers lock when it ends. */
export function finalPatch(snap, secs, now) {
  const { quiz, stage } = snap.game;
  if (stage !== 'quiz' || quiz.shown < snap.sheet.length || !(secs === 0 ? quiz.closing : secs >= 5 && secs <= 180)) return null;
  return { game: { stage_at: iso(now), ...S.timed(secs, now), quiz: { ...quiz, fresh: false, timeUp: true, closing: secs > 0 } } };
}

/** Swaps a question that hasn't been shown for another. The old one isn't offered again in this game. */
export function swapPatch(snap, id, question) {
  const { quiz } = snap.game;
  const place = snap.sheet.findIndex((r) => r.id === id);
  if (snap.game.stage !== 'quiz' || place < quiz.shown) return null;
  return {
    sheet: [{ id, question_id: question.id, picture_url: question.pictureUrl || null }],
    game: { quiz: { ...quiz, skipped: [...quiz.skipped, snap.sheet[place].question_id] } },
    quiet: true,
  };
}

const unshown = (snap) => snap.sheet.slice(snap.game.quiz.shown).map((r) => r.id);

/** Locks the round. */
export function completePatch(snap, now) {
  const { quiz, stage } = snap.game;
  if (stage !== 'quiz' || !quiz.shown) return null;
  return { game: { ...S.toStage('check', now).game, quiz: { ...quiz, count: quiz.shown, closing: false } }, drop: unshown(snap) };
}

function toAnswer(snap, at, now, quiz = snap.game.quiz) {
  return { ...S.toStage('answers', now).game, round_id: snap.sheet[at - 1].id, round_no: quiz.round * 100 + at, quiz: { ...quiz, at } };
}

/** The round has been checked: counts the scores and shows the first answer. */
export function checkedPatch(snap, seen, now) {
  if (snap.game.stage !== 'check') return null;
  const accepted = accept(snap, seen);
  const sheet = snap.sheet.map((r) => ({ ...r, ...accepted.find((a) => a.id === r.id) }));
  const { quiz } = snap.game;
  const counted = { ...quiz, checked: [...quiz.checked, quiz.round], scores: { ...quiz.scores, [quiz.round]: scoreSheet(sheet) } };
  return { sheet: accepted, game: toAnswer(snap, 1, now, counted) };
}

/** From one answer to the next, then to the scores. */
export function nextAnswer(snap, now) {
  const { at } = snap.game.quiz;
  return at < snap.sheet.length ? { game: toAnswer(snap, at + 1, now) } : S.toStage('scores', now);
}

export function endPatch(snap, now) {
  return { ...S.toStage('final', now), drop: snap.game.stage === 'quiz' ? unshown(snap) : [] };
}

/* ---------- What each screen may see ---------- */

/** A round's score stays hidden until its answers have all been shown. */
export function total(snap, id) {
  if (!snap.game.quiz) return 0;
  return roundScores(snap, id).reduce((sum, r) => sum + r.score, 0);
}

/** What a player or team scored in each round that everyone has seen the answers to: [{ round, score }]. */
function roundScores(snap, id) {
  const { quiz, stage } = snap.game;
  return Object.entries(quiz.scores).map(([round, scores]) => ({ round: Number(round), score: scores[id] || 0 }))
    .filter((r) => r.round < quiz.round || stage === 'scores' || stage === 'final').sort((a, b) => a.round - b.round);
}

const { ranked } = S;

/** Changes a view from stages.mjs to suit this mode. */
function dress(view, snap, now) {
  const { quiz, stage } = snap.game;
  const { teams } = view.settings;
  const host = S.hostOf(snap);
  const quizmaster = S.present(snap).find((p) => p.id === host);
  view.quizmaster = quizmaster ? { id: host, name: quizmaster.name } : null;
  view.players = ranked(contestants(snap).map((p) => ({
    id: p.id, name: p.name, team: teams ? p.team : null, isHost: false, score: total(snap, entrantOf(snap, p)),
  })));
  view.teams = teams ? ranked(entrants(snap).map((t) => ({ team: t.team, multiplier: 1, score: total(snap, t.id) }))) : [];
  delete view.evenCounts;
  if (!quiz || stage === 'lobby') return view;

  view.quiz = {
    round: quiz.round, rounds: view.settings.rounds, category: quiz.category, count: quiz.count, shown: quiz.shown, at: quiz.at,
    last: quiz.round >= view.settings.rounds, timeUp: stage === 'quiz' && !!quiz.timeUp, closing: stage === 'quiz' && !!quiz.closing,
  };
  const row = snap.sheet[quiz.at - 1];
  if (!row || (stage !== 'quiz' && stage !== 'answers')) view.question = null;
  if (stage === 'quiz' && row) {
    const at = S.timeline(view.settings, 'write', row.question.text, null, clipMs(row.picture_url));
    view.questionAt = view.stageAt + (quiz.fresh ? at.question : 0);
    view.startAt = view.stageAt + (quiz.fresh ? at.start : 0);
    if (quiz.fresh && at.sound) view.soundAt = view.stageAt + at.sound;
    view.letterMs = quiz.fresh && view.settings.teleprinter ? S.LETTER_MS : 0;
    view.entrants = entrants(snap);
    view.progress = { done: row.answers.filter((a) => a.text).map((a) => a.entrant) };
  }
  if (stage === 'answers' && row) {
    const people = entrants(snap);
    view.revealAt = view.stageAt + REVEAL_MS;
    view.answer = {
      text: row.question.answer, fact: row.question.fact, of: people.length,
      right: people.filter((e) => row.answers.some((a) => a.entrant === e.id && a.text && judge(row, a.text).ok)).map((e) => e.name),
    };
  }
  return view;
}

export function tvView(snap, now) {
  return dress(S.tvView(snap, now), snap, now);
}

/** The questions a player has had so far, with their own answers. Marks and real answers come once the TV has shown them. */
function playerSheet(snap, view, player) {
  const { quiz, stage } = snap.game;
  const entrant = entrantOf(snap, player);
  const shown = stage === 'quiz' ? snap.sheet.slice(0, quiz.shown) : snap.sheet;
  return shown.map((row, i) => {
    const mine = row.answers.find((a) => a.entrant === entrant);
    const open = stage === 'scores' || (stage === 'answers' && i < quiz.at);
    const newest = i + 1 === quiz.at;
    return {
      id: row.id, no: i + 1, text: row.question.text, picture: clipMs(row.picture_url) ? null : row.picture_url, sound: clipMs(row.picture_url) > 0,
      // When a phone may show it: after the TV has.
      from: stage === 'quiz' && quiz.fresh && newest ? view.startAt : stage === 'answers' && newest ? view.revealAt : 0,
      mine: mine?.text || '', at: mine ? Date.parse(mine.updated_at) : 0,
      by: mine && mine.player_id !== player.id ? snap.players.find((p) => p.id === mine.player_id)?.name || null : null,
      ...(open ? { answer: row.question.answer, right: !!mine?.text && judge(row, mine.text).ok } : {}),
    };
  });
}

/** A whole round for the quizmaster, with the answers. */
export function masterSheet(snap) {
  const people = entrants(snap);
  return snap.sheet.map((row, i) => ({
    id: row.id, no: i + 1, text: row.question.text, answer: row.question.answer, accepted: row.question.accepted || [], fact: row.question.fact,
    picture: clipMs(row.picture_url) ? null : row.picture_url, sound: clipMs(row.picture_url) > 0, ...marking(row, people),
  }));
}

export function playerView(snap, player, now) {
  const view = dress(S.playerView(snap, player, now), snap, now);
  const { quiz, stage } = snap.game;
  const isMasters = view.me.isHost;
  const out = player.id === snap.game.host_id;
  view.me.team = out ? null : view.me.team;
  view.me.score = out ? 0 : total(snap, entrantOf(snap, player));
  view.me.out = out;
  if (quiz && !out && (stage === 'scores' || stage === 'final')) view.me.rounds = roundScores(snap, entrantOf(snap, player));
  if (!quiz || stage === 'lobby' || stage === 'final') return view;
  if (isMasters) {
    if (stage === 'scores') view.categories = snap.categories || []; // to choose the next round's
    view.marking = masterSheet(snap);
    view.quiz.short = quiz.short;
    view.quiz.checked = quiz.checked;
    if (stage === 'check') {
      const scores = scoreSheet(snap.sheet);
      view.tally = ranked(entrants(snap).map((e) => ({ name: e.name, score: scores[e.id] || 0 })));
    }
  } else if (!out) view.sheet = playerSheet(snap, view, player);
  return view;
}
