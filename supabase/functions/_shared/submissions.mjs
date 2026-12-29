/** Checks a question sent in by a family member or loaded from a spreadsheet. Pure, and tested in tests/. */
import { answerKey, isTooClose, MAX_ANSWER_LENGTH, normalise } from './rules.mjs';

const MAX_QUESTION = 120;
const MAX_FACT = 120;
const MIN_SAMPLES = 3;
const MAX_SAMPLES = 5;

/** The name a stored picture or sound is given. A question has one or the other, called its `picture` throughout. */
export const PICTURE = /^[0-9a-f-]{36}(\.jpg|_\d{1,5}\.wav)$/;

/** How long a sound lasts, in ms, from its name or a link to it. 0 for a picture or nothing. */
export const clipMs = (name) => Number(/_(\d{1,5})\.wav/.exec(name || '')?.[1] || 0);

const WAV_RATE = 22050;
const MAX_CLIP_MS = 10100;

/** What an uploaded file is: { type, ending } for its name, or null if it isn't one we take. */
export function fileKind(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { type: 'image/jpeg', ending: '.jpg' };
  const word = (at) => String.fromCharCode(...bytes.slice(at, at + 4));
  if (bytes.length < 46 || word(0) !== 'RIFF' || word(8) !== 'WAVE' || word(36) !== 'data') return null;
  // Only the format our pages make, so that the length can be worked out: one channel of 16-bit samples.
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  if (view.getUint16(20, true) !== 1 || view.getUint16(22, true) !== 1 || view.getUint32(24, true) !== WAV_RATE || view.getUint16(34, true) !== 16) return null;
  const ms = Math.round((bytes.length - 44) / 2 / WAV_RATE * 1000);
  return ms > 0 && ms <= MAX_CLIP_MS ? { type: 'audio/wav', ending: `_${ms}.wav` } : null;
}

const tidy = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

function lines(list, most) {
  return (Array.isArray(list) ? list : []).map(tidy).filter((x) => normalise(x)).slice(0, most);
}

/** Returns { question } ready to save, or { problem } with a message for the person. */
export function checkQuestion(input, { min = MIN_SAMPLES, max = MAX_SAMPLES } = {}) {
  const question = {
    id: input?.id ? String(input.id) : null,
    text: tidy(input?.text),
    answer: tidy(input?.answer),
    accepted: lines(input?.accepted, 10),
    samples: lines(input?.samples, max),
    fact: tidy(input?.fact) || null,
    picture: PICTURE.test(input?.picture) ? input.picture : null,
  };
  const { text, answer, accepted, samples, fact } = question;
  if (!normalise(text)) return { problem: 'Type the question first' };
  if (text.length > MAX_QUESTION) return { problem: `Keep the question under ${MAX_QUESTION} letters` };
  if (!normalise(answer)) return { problem: 'Type the real answer' };
  if ([answer, ...accepted, ...samples].some((x) => x.length > MAX_ANSWER_LENGTH)) {
    return { problem: `Keep each answer under ${MAX_ANSWER_LENGTH} letters` };
  }
  if (samples.length < min) return { problem: `It needs at least ${min} wrong answers` };
  const close = samples.find((s) => isTooClose(s, question));
  if (close) return { problem: `"${close}" is too close to the real answer` };
  if (new Set(samples.map(answerKey)).size < samples.length) return { problem: 'Two of the wrong answers are the same' };
  if (fact && fact.length > MAX_FACT) return { problem: `Keep the extra fact under ${MAX_FACT} letters` };
  return { question };
}
