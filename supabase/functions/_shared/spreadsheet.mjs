/**
 * Reads questions from a spreadsheet: one per row, as question, real answer, then any wrong answers. A cell after
 * the answer that holds only the file name of a picture or sound, such as cake.jpg or bell.mp3, adds it.
 * Takes tab or comma separated text, from a file or pasted. Pure, and tested in tests/spreadsheet.test.mjs.
 */
import { answerKey, normalise } from './rules.mjs';
import { checkQuestion } from './submissions.mjs';

export const MAX_ROWS = 500;
export const QUICK_SAMPLES = 3; // Quick quiz needs this many wrong answers
const MAX_SAMPLES = 10;
const FILE_NAME = /^[^\\/:*?"<>|]+\.(jpe?g|png|webp|gif|heic|heif|bmp|avif|mp3|m4a|wav|ogg|oga|opus|aac|flac)$/i;

/** The character between columns, judged from the first row that has anything in it. */
function separator(text) {
  const first = text.split('\n').find((line) => line.trim()) || '';
  if (first.includes('\t')) return '\t';
  const count = (c) => first.split(c).length;
  return count(';') > count(',') ? ';' : ',';
}

/** Where the quoted cell starting at `from` ends, or -1 if it only happens to begin with a quotation mark. */
function closingQuote(text, from, sep) {
  for (let i = from + 1; i < text.length; i++) {
    if (text[i] !== '"') continue;
    if (text[i + 1] === '"') i++;
    else return i + 1 === text.length || text[i + 1] === sep || text[i + 1] === '\n' ? i : -1;
  }
  return -1;
}

export function parseRows(input) {
  const text = String(input ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const sep = separator(text);
  const rows = [[]];
  let i = 0;
  while (i < text.length) {
    const end = text[i] === '"' ? closingQuote(text, i, sep) : -1;
    let cell;
    if (end > 0) {
      cell = text.slice(i + 1, end).replace(/""/g, '"');
      i = end + 1;
    } else {
      const start = i;
      while (i < text.length && text[i] !== sep && text[i] !== '\n') i++;
      cell = text.slice(start, i);
    }
    rows[rows.length - 1].push(cell.replace(/\s+/g, ' ').trim());
    if (text[i] === '\n') rows.push([]);
    i++;
  }
  return rows;
}

const isHeading = (row) => /^question/i.test(row[0] || '') && /answer/i.test(row[1] || '');

/** Returns { questions, problems: [{ row, message }], few }. A question's `picture` is a file name. `few` have too few wrong answers for Quick quiz. */
export function readQuestions(text) {
  const rows = parseRows(text).map((cells, i) => ({ row: i + 1, cells })).filter((r) => r.cells.some(Boolean));
  if (rows.length && isHeading(rows[0].cells)) rows.shift();
  if (rows.length > MAX_ROWS) return { questions: [], few: 0, problems: [{ row: rows[MAX_ROWS].row, message: `Only ${MAX_ROWS} questions can be loaded at a time` }] };
  const questions = [];
  const problems = [];
  const seen = new Map();
  for (const { row, cells } of rows) {
    const [question, answer, ...others] = cells;
    const named = others.filter((x) => FILE_NAME.test(x));
    const picture = named[0]?.toLowerCase() || null;
    const samples = others.filter((x) => normalise(x) && !FILE_NAME.test(x));
    // The same wrong answer twice does no harm here, so keep one.
    const unique = samples.filter((x, i) => samples.findIndex((y) => answerKey(y) === answerKey(x)) === i);
    let problem = !normalise(question) ? 'There is no question in the first column' : !normalise(answer) ? 'There is no real answer in the second column'
      : named.length > 1 ? 'Use only one picture or sound' : null;
    let checked;
    if (!problem) {
      checked = checkQuestion({ text: question, answer, samples: unique }, { min: 0, max: MAX_SAMPLES });
      problem = checked.problem;
    }
    if (!problem && seen.has(checked.question.text)) problem = `The same question is in row ${seen.get(checked.question.text)}`;
    if (problem) problems.push({ row, message: problem });
    else {
      seen.set(checked.question.text, row);
      questions.push({ text: checked.question.text, answer: checked.question.answer, samples: checked.question.samples, picture });
    }
  }
  return { questions, problems, few: questions.filter((q) => q.samples.length < QUICK_SAMPLES).length };
}
