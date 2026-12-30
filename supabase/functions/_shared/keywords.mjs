/**
 * QuizMaster mode: whether an answer has the key words of the real one, so that it starts off marked right. It is
 * only a suggestion, which the quizmaster checks. Pure functions, tested in tests/keywords.test.mjs.
 */
import { normalise, similar } from './rules.mjs';

const set = (words) => new Set(words.split(' '));
const SMALL = set('A AN THE HE SHE IT ITS THEY WE I IM WAS WERE IS ARE BE BY TO OF IN ON AT FOR WITH AND HIS HER THEIR SOME THAT THIS ' +
  'THINK MAYBE PROBABLY PERHAPS GUESS CALLED DE DA DI DU LA LE EL VAN VON DER ' +
  'MR MRS MISS DR DOCTOR SIR LORD LADY');
/** Too common to be the word that matters: "ocean" doesn't answer "Pacific Ocean". */
const COMMON = set('MOUNT MOUNTAIN MT OCEAN RIVER LAKE SEA DESERT KING QUEEN SAINT ST PRINCE PRINCESS ' +
  'PRESIDENT CAPTAIN CITY ISLAND ISLANDS REPUBLIC UNITED GREAT');
/** Without these it is a different answer: "Korea" for "North Korea". */
const VITAL = set('NEW NORTH SOUTH EAST WEST NORTHERN SOUTHERN EASTERN WESTERN');
const isVital = (w) => VITAL.has(w) || /\d/.test(w) || /^[IVX]{2,}$/.test(w);
const singular = (w) => (w.length > 3 ? w.replace(/S$/, '') : w);
const same = (a, b) => singular(a) === singular(b) || similar(a, b);

function words(text) {
  return normalise(text).split(' ').filter((w) => w && !SMALL.has(w));
}

/** The words that can stand for the whole of a real answer, such as a person's surname. */
function keysOf(real, all) {
  const vital = all.filter(isVital);
  if (vital.some((w) => /\d/.test(w))) return vital;
  if (/[,/&;]|\b(and|or)\b/i.test(real)) return []; // a list or a pair: one of them isn't enough
  const rest = all.filter((w) => !COMMON.has(w) && !VITAL.has(w) && w.length > 2);
  if (!rest.length) return [];
  const longest = rest.reduce((a, b) => (b.length >= a.length ? b : a));
  const last = real.trim().split(/\s+/).pop();
  // "Neil Armstrong" is known by its last word, but "blue whale" by its first.
  return last[0] !== last[0].toLowerCase() ? [rest[rest.length - 1], longest] : [rest[0]];
}

function matches(text, real) {
  const given = words(text);
  const wanted = words(real);
  if (!given.length || !wanted.length) return false;
  const has = (w) => given.some((g) => same(g, w));
  if (!wanted.filter(isVital).every(has)) return false;
  const numbers = (list) => list.filter((w) => /\d/.test(w));
  if (numbers(wanted).length && numbers(given).length !== numbers(wanted).length) return false; // "12 or 13"
  if (wanted.every(has)) return true; // the whole answer, with something added
  // Part of the answer, with nothing else that could make it a different one. "Chris" and "C" are fine for "Christopher".
  const fits = (g) => wanted.some((w) => same(g, w) || w.startsWith(g));
  return given.every(fits) && keysOf(real, wanted).some(has);
}

export function hasKeyWords(text, real) {
  // Somebody naming two answers, or saying what it isn't.
  if (/\b(or|not)\b|\//i.test(text) && !/\b(or|not)\b|\//i.test(real)) return false;
  const short = real.replace(/\([^)]*\)/g, ' ').trim(); // "Mars (the red planet)"
  return matches(text, real) || (short !== real && matches(text, short));
}
