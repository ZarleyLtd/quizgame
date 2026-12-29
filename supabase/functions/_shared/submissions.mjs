/** Checks a question sent in by a family member or loaded from a spreadsheet. Pure, and tested in tests/. */
import { answerKey, isTooClose, MAX_ANSWER_LENGTH, normalise } from './rules.mjs';

const MAX_QUESTION = 120;
const MAX_FACT = 120;
const MIN_SAMPLES = 3;
const MAX_SAMPLES = 5;

/** The name a stored picture is given. */
export const PICTURE = /^[0-9a-f-]{36}\.jpg$/;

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
