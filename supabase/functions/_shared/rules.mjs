/**
 * QuizGame rules: answers, whose are shown, scoring and teams.
 * Pure functions with no database or network, tested in tests/rules.test.mjs.
 */

/**
 * Voices are switched off: the owner found computer voices too artificial and wants sound effects only until there
 * are recorded ones. Turn `phrases` on when the recordings are in assets/audio (docs/phrases.md).
 * Background music is on. Its tune is assets/audio/music.mp3.
 */
export const VOICES = { phrases: false, reading: false, music: true };

export const DEFAULT_SETTINGS = {
  title: '', // the host's name for this game, shown on the TV and phones
  mode: 'bluff', // or 'quick': no writing, the wrong answers are the question's samples. Or 'master': see master.mjs
  teams: 0, // 0 = individual play, otherwise 2 to 6
  questions: 8,
  rounds: 4, // these four are for QuizMaster mode
  perRound: 5,
  quizSecs: 60, // for each question. 0 = the quizmaster moves on by hand
  roundCategories: [], // one for each round. '' or missing = mixed, '*family' = the family's own questions
  truthPoints: 1000,
  foolPoints: 500,
  scaleFooling: true,
  doubleFinal: true,
  writeSecs: 45, // 0 = no limit
  voteSecs: 20,
  quickSecs: 30, // to answer in Quick quiz
  warnSecs: 5, // how long before time runs out the TV warns everyone
  shown: 0, // 0 = automatic, otherwise 3 to 11 in total
  scaleTeams: true,
  foolTeammates: false,
  categories: [], // empty = all
  source: 'library', // or 'family': the family's own questions first. Needs a family code
  reports: true, // players can report a problem with a question
  sound: true, // sound effects on the TV
  music: true, // on the TV while a timer runs, until the warning that time is running out
  phrases: false, // short spoken phrases on the TV, such as "Enter your fake answers now!"
  teleprinter: true, // the TV types out the question, then shows the answers after a pause
  read: 'off', // or 'tv' or 'phone': what reads questions and answers aloud. 'phone' is the host's
};

const CHOICES = { mode: ['bluff', 'quick', 'master'], source: ['library', 'family'], read: ['off', 'tv', 'phone'] };
/** Settings that don't affect scoring, so the host can change them during a game. Rounds already asked keep their category. */
const ANYTIME_KEYS = ['title', 'writeSecs', 'voteSecs', 'quickSecs', 'quizSecs', 'warnSecs', 'reports', 'sound', 'music', 'phrases', 'teleprinter', 'read', 'roundCategories'];
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 40;
export const MAX_ANSWER_LENGTH = 60;
const MAX_TITLE_LENGTH = 30;
const MIN_OPTIONS = 5;
const MAX_OPTIONS = 12; // what fits on the TV
const MAX_LIES = MAX_OPTIONS - 1; // the truth takes one place
const SETTER_SAMPLES = 2;
const FULL_VALUE_UP_TO = 7; // people you could fool before each is worth less

/* ---------- Settings ---------- */

const LIMITS = {
  teams: [0, 6],
  questions: [1, 20],
  rounds: [1, 10],
  perRound: [1, 15],
  truthPoints: [0, 2000],
  foolPoints: [0, 1000],
  writeSecs: [0, 180],
  voteSecs: [0, 180],
  quickSecs: [0, 180],
  quizSecs: [0, 180],
  warnSecs: [5, 15],
  shown: [0, MAX_LIES],
};

/** Merges a change into the current settings, ignoring anything unknown or out of range. */
export function mergeSettings(current, change, inGame = false) {
  const next = { ...DEFAULT_SETTINGS, ...current };
  for (const [key, value] of Object.entries(change || {})) {
    if (inGame && !ANYTIME_KEYS.includes(key)) continue;
    if (LIMITS[key]) {
      const n = Math.round(Number(value));
      const [min, max] = LIMITS[key];
      if (!Number.isFinite(n) || n < min || n > max) continue;
      if (key === 'teams' && n === 1) continue;
      if (key === 'shown' && (n === 1 || n === 2)) continue;
      next[key] = n;
    } else if (CHOICES[key]) {
      if (CHOICES[key].includes(value)) next[key] = value;
    } else if (typeof DEFAULT_SETTINGS[key] === 'boolean') {
      next[key] = value === true;
    } else if (key === 'title') {
      if (typeof value === 'string') next[key] = [...value.replace(/\s+/g, ' ').trim()].slice(0, MAX_TITLE_LENGTH).join('').trim();
    } else if (key === 'categories' && Array.isArray(value)) {
      next[key] = value.filter((c) => typeof c === 'string').slice(0, 50);
    } else if (key === 'roundCategories' && Array.isArray(value)) {
      next[key] = value.slice(0, LIMITS.rounds[1]).map((c) => (typeof c === 'string' ? c.slice(0, 60) : ''));
    }
  }
  return next;
}

/* ---------- Comparing answers ---------- */

const FILLER = new Set(
  ('A AN THE HE SHE IT THEY WAS WERE IS ARE BE BEING BEEN BY TO OF IN ON AT FOR WITH AND HIS HER ITS THEIR ' +
    'SOME THAT THIS').split(' '),
);

/** Capitals, no accents or punctuation, no leading article. */
export function normalise(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(/['’`]/g, '')
    .replace(/(\d)[,\s](?=\d{3}\b)/g, '$1')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^(A|AN|THE) (?=\S)/, '');
}

/** Same words, whatever the spacing. */
export function answerKey(text) {
  return normalise(text).replace(/ /g, '');
}

function core(text) {
  const words = normalise(text).split(' ');
  const kept = words.filter((w) => !FILLER.has(w));
  return (kept.length ? kept : words).join('');
}

function distance(a, b, limit) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** The same words, allowing for spelling mistakes. */
export function similar(a, b) {
  const x = core(a);
  const y = core(b);
  if (x === y) return true;
  // 1923 and 1924 are different answers, not a typo.
  if ((x.match(/\d+/g) || []).join() !== (y.match(/\d+/g) || []).join()) return false;
  const shortest = Math.min(x.length, y.length);
  const limit = shortest >= 9 ? 2 : shortest >= 5 ? 1 : 0;
  return limit > 0 && distance(x, y, limit) <= limit;
}

/** Is this the real answer, or near enough that showing both would be unfair? */
export function isTooClose(text, question) {
  return [question.answer, ...(question.accepted || [])].some((real) => similar(text, real));
}

export function cleanAnswer(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_ANSWER_LENGTH).toUpperCase();
}

/* ---------- Choosing whose answers are shown ---------- */

export function shuffle(list, rng = Math.random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** How many wrong answers to show: { total } in individual play, { perTeam } in team play. */
export function quota(settings) {
  const total = settings.shown || MAX_LIES;
  if (!settings.teams) return { total };
  // Rounding up must not take the teams' shares past what fits.
  const most = Math.floor(MAX_LIES / settings.teams);
  return { perTeam: Math.min(most, Math.max(1, Math.round(total / settings.teams))) };
}

/** Numbers of questions that give everyone equal turns at being shown, or [] if it is always equal or no number works. */
export function evenQuestionCounts(settings, players) {
  if (settings.mode !== 'bluff') return [];
  const q = quota(settings);
  const groups = settings.teams
    ? groupBy(players, (p) => p.team).map((g) => [g.length, q.perTeam])
    : [[players.length, q.total]];
  const uneven = groups.filter(([size, shown]) => size > shown);
  if (!uneven.length) return [];
  const counts = [];
  for (let n = 3; n <= 20; n++) if (uneven.every(([size, shown]) => (n * shown) % size === 0)) counts.push(n);
  return counts;
}

function groupBy(list, keyOf) {
  const map = new Map();
  for (const item of list) {
    const key = keyOf(item);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  }
  return [...map.values()];
}

/**
 * Picks the answers to show: least-shown players first, random between equals.
 * Identical answers are merged, and count as shown for everyone who wrote them.
 * Returns [{ text, authors: [playerId] }].
 */
export function chooseShown(answers, players, settings, rng = Math.random) {
  const byId = new Map(players.map((p) => [p.id, p]));
  const queue = shuffle(answers.filter((a) => byId.has(a.player_id)), rng)
    .sort((a, b) => byId.get(a.player_id).shown - byId.get(b.player_id).shown);
  const q = quota(settings);
  const chosen = new Map();
  const used = new Map();
  for (const answer of queue) {
    const key = answerKey(answer.text);
    if (chosen.has(key)) {
      chosen.get(key).authors.push(answer.player_id);
      continue;
    }
    const group = settings.teams ? byId.get(answer.player_id).team : 'all';
    const limit = settings.teams ? q.perTeam : q.total;
    if ((used.get(group) || 0) >= limit) continue;
    used.set(group, (used.get(group) || 0) + 1);
    chosen.set(key, { text: answer.text, authors: [answer.player_id] });
  }
  // A second pass catches people who wrote a chosen answer but were earlier in the queue.
  for (const answer of queue) {
    const match = chosen.get(answerKey(answer.text));
    if (match && !match.authors.includes(answer.player_id)) match.authors.push(answer.player_id);
  }
  return [...chosen.values()];
}

/**
 * The full list to vote on, shuffled and lettered.
 * If the person who set the question is playing, some of their sample wrong answers are always shown,
 * because those are their only way to score on it.
 */
export function buildOptions(question, answers, players, settings, rng = Math.random, setterPlaying = false) {
  const crowded = setterPlaying && !settings.teams && quota(settings).total > MAX_OPTIONS - 2;
  const lies = chooseShown(answers, players, crowded ? { ...settings, shown: MAX_OPTIONS - 2 } : settings, rng).map((l) => ({ ...l, kind: 'player' }));
  const options = [...lies, { text: question.answer, authors: [], kind: 'truth' }];
  const target = Math.max(MIN_OPTIONS, setterPlaying ? Math.min(MAX_OPTIONS, options.length + SETTER_SAMPLES) : 0);
  for (const sample of shuffle(question.samples || [], rng)) {
    if (options.length >= target) break;
    if (isTooClose(sample, question) || options.some((o) => similar(o.text, sample))) continue;
    options.push({ text: sample, authors: [], kind: 'sample' });
  }
  return shuffle(options, rng).map((o, i) => ({
    key: String.fromCharCode(65 + i),
    ...o,
    text: String(o.text).toUpperCase(),
  }));
}

/** How many of their own questions one player may sit out in a game. */
export function sitOutLimit(settings) {
  return Math.max(1, Math.floor(settings.questions / 4));
}

/* ---------- Scoring ---------- */

/** Points for each person fooled, given how many people this author could have fooled. */
export function foolValue(settings, foolable) {
  if (!settings.scaleFooling || foolable <= FULL_VALUE_UP_TO) return settings.foolPoints;
  return Math.round((settings.foolPoints * FULL_VALUE_UP_TO) / foolable / 5) * 5;
}

/**
 * Scores one question. `setterId` is the player who set it, if any: they sit out, and get half
 * the usual fooling points when their sample wrong answers fool people. In individual play they never
 * get less than everyone else's average. Team scores allow for the missed turn instead.
 * Returns { options: [option + voters + points], gains: { playerId: { truth, fool, average? } } }.
 */
export function scoreRound(options, votes, players, settings, isFinal, setterId = null) {
  const voting = players.filter((p) => p.id !== setterId);
  const byId = new Map(voting.map((p) => [p.id, p]));
  const setter = players.find((p) => p.id === setterId);
  const times = isFinal && settings.doubleFinal ? 2 : 1;
  const gains = Object.fromEntries(players.map((p) => [p.id, { truth: 0, fool: 0 }]));
  const sameTeam = (a, b) => settings.teams > 0 && a.team === b.team;
  const canFool = (author, other) =>
    author.id !== other.id && (settings.foolTeammates || !sameTeam(author, other));

  const scored = options.map((option) => {
    const voters = votes.filter((v) => v.option_key === option.key && byId.has(v.player_id)).map((v) => v.player_id);
    const points = {};
    if (option.kind === 'truth') {
      for (const id of voters) gains[id].truth += settings.truthPoints * times;
    }
    if (option.kind === 'sample' && setter) {
      const foolable = voting.filter((p) => canFool(setter, p)).length;
      const fooled = voters.filter((id) => canFool(setter, byId.get(id))).length;
      points[setterId] = Math.round((fooled * foolValue(settings, foolable) * times) / 2);
      gains[setterId].fool += points[setterId];
    }
    if (option.kind === 'player') {
      const authors = option.authors.map((id) => byId.get(id)).filter(Boolean);
      for (const author of authors) {
        const foolable = voting.filter((p) => canFool(author, p) && !option.authors.includes(p.id)).length;
        const fooled = voters.filter((id) => canFool(author, byId.get(id))).length;
        // Teammates who wrote the same thing share the points, so the team scores once.
        const sharing = authors.filter((a) => a.id === author.id || sameTeam(a, author)).length;
        const won = Math.round((fooled * foolValue(settings, foolable) * times) / sharing);
        points[author.id] = won;
        gains[author.id].fool += won;
      }
    }
    return { ...option, voters, points };
  });
  if (setter && !settings.teams && voting.length) {
    const total = voting.reduce((sum, p) => sum + gains[p.id].truth + gains[p.id].fool, 0);
    const average = Math.round(total / voting.length / 5) * 5;
    if (average > gains[setterId].fool) gains[setterId] = { truth: 0, fool: average, average: true };
  }
  return { options: scored, gains };
}

/**
 * Team totals. Truth points are scaled up for short-handed teams; fooling points are not,
 * because every team has the same number of answers shown.
 * `turns` (questions each member was present for) stands in for team size.
 */
export function teamScores(players, settings) {
  if (!settings.teams) return [];
  const teams = [];
  for (let n = 1; n <= settings.teams; n++) {
    const members = players.filter((p) => p.team === n);
    const sum = (key) => members.reduce((total, p) => total + p[key], 0);
    teams.push({ team: n, size: members.filter((p) => !p.left_at).length, turns: sum('turns'), truth: sum('truth_score'), fool: sum('fool_score') });
  }
  const most = Math.max(...teams.map((t) => t.turns));
  return teams.map((t) => {
    const multiplier = settings.scaleTeams && t.turns > 0 ? most / t.turns : 1;
    return { team: t.team, size: t.size, multiplier: Math.round(multiplier * 100) / 100, score: Math.round(t.truth * multiplier + t.fool) };
  });
}

/** Puts everyone into even teams at random. Returns [{ id, team }]. */
export function shuffleTeams(players, teamCount, rng = Math.random) {
  return shuffle(players, rng).map((p, i) => ({ id: p.id, team: (i % teamCount) + 1 }));
}

/** Gives players without a valid team a place in the smallest one. Returns only the changes. */
export function fillTeams(players, teamCount) {
  const sizes = Array.from({ length: teamCount }, (_, i) => players.filter((p) => p.team === i + 1).length);
  const changes = [];
  for (const p of players) {
    if (p.team >= 1 && p.team <= teamCount) continue;
    const smallest = sizes.indexOf(Math.min(...sizes));
    sizes[smallest]++;
    changes.push({ id: p.id, team: smallest + 1 });
  }
  return changes;
}
