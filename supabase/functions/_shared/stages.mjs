/**
 * QuizGame stages and views. Pure functions over a snapshot from quizgame.load_game:
 * { game, players, round, question, answers, votes, categories, family }.
 * Stages: lobby → (write → vote → reveal → scores) × questions → final. Quick quiz has no write stage.
 */
import {
  DEFAULT_SETTINGS, VOICES, buildOptions, evenQuestionCounts, fillTeams, scoreRound, teamScores, MIN_PLAYERS,
} from './rules.mjs';
import { clipMs } from './submissions.mjs';

export const GRACE_MS = 1500; // lets answers sent on the last second arrive
const REVEAL_LEAD_MS = 2000;
export const REVEAL_STEP_MS = 5500;
const REVEAL_TRUTH_MS = 4000;
const QUICK_REVEAL_MS = 1500;
export const PHRASE_MS = 2600; // longer than any phrase that introduces a question
export const LETTER_MS = 65; // about 15 letters a second, a comfortable reading speed
const PAUSE_MS = 1800; // between the question and the answers
const CLIP_LEAD_MS = 2000; // time for the TV to fetch a question's sound
const CLIP_GAP_MS = 400; // before and after it
const TALLY_MS = 5000; // the TV adds up the final scores before phones may show who won
// Allowances for reading aloud. Nobody has to report when the voice has finished.
const READ_START_MS = 1000;
const READ_LETTER_MS = 75;
const READ_ANSWER_MS = 700;

const iso = (ms) => new Date(ms).toISOString();

export function settingsOf(snap) {
  const settings = { ...DEFAULT_SETTINGS, ...snap.game.settings };
  if (!VOICES.music) settings.music = false;
  if (!VOICES.phrases) settings.phrases = false;
  if (!VOICES.reading) settings.read = 'off';
  return settings;
}

export function present(snap) {
  return snap.players.filter((p) => !p.left_at);
}

/** The player running the game, if they are here and still connected to an account. Nobody else can host. */
export function hostOf(snap) {
  return present(snap).find((p) => p.id === snap.game.host_id && p.connected)?.id ?? null;
}

/** Marks a player as gone. If they were the host, another connected player takes over, if there is one. */
export function leaving(snap, id, now) {
  const patch = { players: [{ id, left_at: iso(now) }] };
  if (hostOf(snap) === id) patch.game = { host_id: present(snap).find((p) => p.id !== id && p.connected)?.id ?? null };
  return patch;
}

/** The player who set this question, if they are here. They sit it out. */
export function setterOf(snap, question = snap.question) {
  if (!question?.setter_id) return null;
  return present(snap).find((p) => p.setter_id === question.setter_id)?.id ?? null;
}

/**
 * When things happen in a stage, in ms from its start: the question starts to appear, its sound plays if it has one
 * (`clip` is the length), the answers appear, and the timer starts. Phones wait for the TV, so that everyone looks at it. All zero if the extras are switched off.
 */
export function timeline(settings, stage, text, options, clip = 0) {
  const reading = settings.read !== 'off';
  const asks = stage === 'write' || settings.mode === 'quick';
  const question = asks && settings.phrases ? PHRASE_MS : 0;
  let asked = !asks ? 0 : question + Math.max(
    settings.teleprinter ? text.length * LETTER_MS : 0,
    reading ? READ_START_MS + text.length * READ_LETTER_MS : 0,
  );
  const at = { question };
  if (asks && clip) {
    at.sound = Math.max(asked, CLIP_LEAD_MS) + CLIP_GAP_MS;
    asked = at.sound + clip + CLIP_GAP_MS;
  }
  if (stage === 'write') return { ...at, answers: asked, start: asked };
  const answers = asked + (settings.teleprinter || settings.phrases ? PAUSE_MS : 0);
  const read = reading ? options.reduce((ms, o) => ms + READ_ANSWER_MS + o.text.length * READ_LETTER_MS, 0) : 0;
  return { ...at, answers, start: answers + read };
}

/** What to read aloud. Only what the TV is showing: which answer is true is never included. */
function speech(snap) {
  const { stage } = snap.game;
  if (stage !== 'write' && stage !== 'vote') return null;
  return {
    question: stage === 'write' || settingsOf(snap).mode === 'quick' ? [snap.question.text.replace(/_+/g, ' blank ')] : null,
    // Some voices spell out words in capitals.
    answers: stage === 'vote' ? snap.round.options.map((o) => o.text.toLowerCase()) : null,
  };
}

export function timed(secs, now, lead = 0) {
  return { deadline: secs ? iso(now + lead + secs * 1000) : null, paused: false, left_ms: null };
}

/** Number of answers and votes this patch was worked out from. The database rejects it if more arrived. */
function seen(snap) {
  return snap.answers.length + snap.votes.length;
}

export function progress(snap) {
  const done = new Set((snap.game.stage === 'write' ? snap.answers : snap.votes).map((r) => r.player_id));
  const setter = setterOf(snap);
  const players = present(snap).filter((p) => p.id !== setter);
  return { done: players.filter((p) => done.has(p.id)).map((p) => p.id), expected: players.length };
}

/** Should the write or vote stage end now? */
export function isDue(snap, now) {
  const { stage, paused, deadline } = snap.game;
  if (paused || (stage !== 'write' && stage !== 'vote')) return false;
  if (deadline && now >= Date.parse(deadline) + GRACE_MS) return true;
  const p = progress(snap);
  return p.expected > 0 && p.done.length >= p.expected;
}

export function startProblem(snap) {
  if (present(snap).length < MIN_PLAYERS) return `At least ${MIN_PLAYERS} players are needed`;
  const settings = settingsOf(snap);
  if (settings.teams) {
    const players = present(snap);
    const changes = new Map(fillTeams(players, settings.teams).map((c) => [c.id, c.team]));
    const filled = new Set(players.map((p) => changes.get(p.id) || p.team));
    if (filled.size < settings.teams) return 'Every team needs at least one player';
  }
  return null;
}

/** Opens a question. Used for the first and for every later one. */
export function openQuestion(snap, question, now, rng = Math.random) {
  const settings = settingsOf(snap);
  const first = snap.game.stage === 'lobby';
  const quick = settings.mode === 'quick';
  const options = quick ? buildOptions(question, [], [], settings, rng, !!setterOf(snap, question)) : null;
  const stage = quick ? 'vote' : 'write';
  return {
    game: {
      stage,
      round_no: first ? 1 : snap.game.round_no + 1,
      stage_at: iso(now),
      ...timed(quick ? settings.quickSecs : settings.writeSecs, now, timeline(settings, stage, question.text, options, clipMs(question.picture)).start),
    },
    new_round: {
      question_id: question.id,
      ...(quick ? { options } : {}),
      ...(question.pictureUrl ? { picture_url: question.pictureUrl } : {}),
    },
    players: first && settings.teams ? fillTeams(present(snap), settings.teams) : [],
  };
}

/** write → vote */
export function closeWriting(snap, now, rng = Math.random) {
  const settings = settingsOf(snap);
  const setter = setterOf(snap);
  const answers = snap.answers.filter((a) => a.player_id !== setter);
  const options = buildOptions(snap.question, answers, present(snap), settings, rng, !!setter);
  const shownIds = new Set(options.flatMap((o) => o.authors));
  return {
    seen: seen(snap),
    game: { stage: 'vote', stage_at: iso(now), ...timed(settings.voteSecs, now, timeline(settings, 'vote', snap.question.text, options).start) },
    round: { options },
    players: snap.players.filter((p) => shownIds.has(p.id)).map((p) => ({ id: p.id, shown: p.shown + 1 })),
  };
}

/** vote → reveal */
export function closeVoting(snap, now) {
  const settings = settingsOf(snap);
  const players = present(snap);
  const isFinal = snap.game.round_no >= settings.questions;
  const setter = setterOf(snap);
  const { options, gains } = scoreRound(snap.round.options, snap.votes, players, settings, isFinal, setter);
  const quick = settings.mode === 'quick';
  // Quick quiz shows everything at once instead of one wrong answer at a time.
  const steps = quick ? [] : options.filter((o) => o.kind !== 'truth' && o.voters.length)
    .sort((a, b) => a.voters.length - b.voters.length).map((o) => o.key);
  return {
    seen: seen(snap),
    game: {
      stage: 'reveal', stage_at: iso(now), deadline: null, paused: false, left_ms: null,
      reveal_ends_at: iso(now + REVEAL_LEAD_MS + steps.length * REVEAL_STEP_MS + (quick ? QUICK_REVEAL_MS : REVEAL_TRUTH_MS)),
    },
    round: { options, result: { steps, gains, setter } },
    players: players.map((p) => ({
      id: p.id,
      // Sitting out isn't a turn, so a team isn't penalised when one of its members set the question.
      turns: p.turns + (p.id === setter ? 0 : 1),
      truth_score: p.truth_score + gains[p.id].truth,
      fool_score: p.fool_score + gains[p.id].fool,
    })),
  };
}

export function toStage(stage, now) {
  return { game: { stage, stage_at: iso(now), deadline: null, paused: false, left_ms: null } };
}

export function pausePatch(snap, now) {
  const { deadline } = snap.game;
  return { game: { paused: true, left_ms: deadline ? Math.max(0, Date.parse(deadline) - now) : null, deadline: null } };
}

export function resumePatch(snap, now) {
  const left = snap.game.left_ms;
  return { game: { paused: false, left_ms: null, deadline: left == null ? null : iso(now + Math.max(left, 5000)) } };
}

/** Asks the TV to play the question's sound again. It is kept with the round, where the reveal's results also go. */
export function replayPatch(snap, now) {
  const { stage } = snap.game;
  if (!['write', 'vote', 'reveal', 'quiz', 'answers'].includes(stage) || !clipMs(snap.round?.picture_url)) return null;
  return { round: { result: { ...snap.round.result, replay: now } } };
}

/** Same players, scores back to zero. */
export function playAgain(snap, now) {
  return {
    game: { ...toStage('lobby', now).game, round_no: 0, game_no: snap.game.game_no + 1, clear_round: true, quiz: null },
    players: snap.players.map((p) => ({ id: p.id, truth_score: 0, fool_score: 0, turns: 0, shown: 0 })),
  };
}

/* ---------- What each screen may see ---------- */

export function ranked(list) {
  const sorted = [...list].sort((a, b) => b.score - a.score);
  return sorted.map((x) => ({ ...x, rank: 1 + sorted.filter((y) => y.score > x.score).length }));
}

function common(snap, now) {
  const { game, question, round } = snap;
  const settings = settingsOf(snap);
  const host = hostOf(snap);
  const view = {
    now,
    version: game.version,
    code: game.code,
    stage: game.stage,
    gameNo: game.game_no,
    roundNo: game.round_no,
    deadline: game.deadline ? Date.parse(game.deadline) : null,
    paused: game.paused,
    stageAt: Date.parse(game.stage_at),
    settings,
    voices: VOICES,
    players: ranked(present(snap).map((p) => ({
      id: p.id, name: p.name, team: settings.teams ? p.team : null, isHost: p.id === host,
      score: p.truth_score + p.fool_score,
    }))),
    teams: ranked(teamScores(snap.players, settings)),
  };
  if (snap.family) view.family = { id: snap.family.id, name: snap.family.name, left: snap.family.left, setters: snap.family.setters };
  if (question && game.stage !== 'lobby' && game.stage !== 'final') {
    view.question = { text: question.text, category: question.category, setBy: question.setter_name || null, picture: null };
    const url = round?.picture_url || null;
    if (!clipMs(url)) view.question.picture = url;
    else {
      view.question.sound = url;
      view.replayAt = round.result?.replay || null;
    }
  }
  if (game.stage === 'final') view.winnerAt = view.stageAt + TALLY_MS;
  if (game.stage === 'write' || game.stage === 'vote') {
    view.progress = progress(snap);
    view.sittingOut = setterOf(snap);
    const at = timeline(settings, game.stage, question.text, round?.options, clipMs(round?.picture_url));
    view.questionAt = view.stageAt + at.question;
    if (at.sound) view.soundAt = view.stageAt + at.sound;
    view.answersAt = view.stageAt + at.answers;
    view.startAt = view.stageAt + at.start;
    view.letterMs = settings.teleprinter ? LETTER_MS : 0;
  }
  if ((game.stage === 'reveal' || game.stage === 'scores') && round?.result?.gains) {
    view.reveal = {
      endsAt: Date.parse(game.reveal_ends_at),
      stepMs: REVEAL_STEP_MS,
      leadMs: REVEAL_LEAD_MS,
      steps: round.result.steps,
      options: round.options,
      fact: question.fact,
      setter: round.result.setter || null,
    };
    const everyone = Object.fromEntries(snap.players.map((p) => [p.id, p.name]));
    view.names = everyone;
  }
  return view;
}

export function tvView(snap, now) {
  const view = common(snap, now);
  if (snap.game.stage === 'vote') view.options = snap.round.options.map(({ key, text }) => ({ key, text }));
  if (view.settings.read === 'tv') view.speech = speech(snap);
  return view;
}

export function playerView(snap, player, now) {
  const view = common(snap, now);
  const { stage } = snap.game;
  const mine = snap.answers.find((a) => a.player_id === player.id);
  const vote = snap.votes.find((v) => v.player_id === player.id);
  view.me = {
    id: player.id, name: player.name, team: view.settings.teams ? player.team : null,
    isHost: player.id === hostOf(snap), score: player.truth_score + player.fool_score,
    answer: mine ? mine.text : null, vote: vote ? vote.option_key : null, setterId: player.setter_id || null,
  };
  if (stage === 'vote' && view.sittingOut !== player.id) {
    const own = snap.round.options.find((o) => o.authors.includes(player.id));
    view.me.shown = !!own;
    view.options = snap.round.options.filter((o) => o !== own).map(({ key, text }) => ({ key, text }));
  }
  if (view.settings.read === 'phone' && view.me.isHost) view.speech = speech(snap);
  if ((stage === 'reveal' || stage === 'scores') && snap.round?.result?.gains) {
    view.me.gain = snap.round.result.gains[player.id] || { truth: 0, fool: 0 };
    view.me.shown = snap.round.options.some((o) => o.authors.includes(player.id));
  }
  if (view.family) {
    // Who has already said which questions are theirs, so that two people can't choose the same name.
    view.family.setters = snap.family.setters.map((s) => ({
      ...s, takenBy: present(snap).find((p) => p.setter_id === s.id && p.id !== player.id)?.name || null,
    }));
  }
  if (stage === 'lobby' && view.me.isHost) {
    view.categories = snap.categories || [];
    view.evenCounts = evenQuestionCounts(view.settings, present(snap));
  }
  return view;
}
