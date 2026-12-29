import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRows, readQuestions, MAX_ROWS } from '../supabase/functions/_shared/spreadsheet.mjs';

// Made-up questions: real ones never go in this repo.
test('reads tabs, commas and semicolons, with quoted cells', () => {
  assert.deepEqual(parseRows('a\tb, c\td\r\ne\tf'), [['a', 'b, c', 'd'], ['e', 'f']]);
  assert.deepEqual(parseRows('\uFEFFa,"b, ""c""",d\n"two\nlines",x'), [['a', 'b, "c"', 'd'], ['two lines', 'x']]);
  assert.deepEqual(parseRows('a;b;c, d'), [['a', 'b', 'c, d']]);
  assert.deepEqual(parseRows('"Bing" was a test?\tyes'), [['"Bing" was a test?', 'yes']], 'an ordinary quotation mark');
  assert.deepEqual(parseRows('"never closed\tb\nc\td'), [['"never closed', 'b'], ['c', 'd']]);
});

test('wrong answers are optional, and a heading row is ignored', () => {
  const r = readQuestions('Question Text\tReal answer\tFake\n\nTest one?\tPurple teapot\nTest two?\tGreen hat\tRed kettle\t\tBlue mug\tOld boot\tred kettle\n');
  assert.deepEqual(r.questions.map((q) => q.samples), [[], ['Red kettle', 'Blue mug', 'Old boot']]);
  assert.equal(r.few, 1);
  assert.deepEqual(r.problems, []);
  assert.equal(readQuestions('Question the test?\tYes').questions.length, 1, 'not a heading');
});

test('problems name the row in the sheet, and the other rows still load', () => {
  const r = readQuestions(['Test one?\tPurple teapot', '', 'No answer?', '\tOrphan', 'Test one?\tAgain', 'Close?\tPurple teapot\tpurple teapots', 'Long?\t' + 'x'.repeat(61), 'Last?\tFine'].join('\n'));
  assert.deepEqual(r.problems.map((p) => p.row), [3, 4, 5, 6, 7]);
  assert.match(r.problems[2].message, /row 1/);
  assert.equal(r.questions.length, 2);
  const many = readQuestions(Array.from({ length: MAX_ROWS + 1 }, (_, i) => `Q ${i}?\tyes`).join('\n'));
  assert.equal(many.questions.length, 0);
  assert.equal(many.problems.length, 1);
});

test('a picture file name is not a wrong answer', () => {
  const [q, r] = readQuestions('Who is this?\tA test robot\tCake.JPG\tA kettle\tA hat\nPlain?\tYes\tNo').questions;
  assert.deepEqual([q.picture, q.samples], ['cake.jpg', ['A kettle', 'A hat']]);
  assert.equal(r.picture, null);
});

test('a sound file name works too, but only one file for each question', () => {
  const { questions, problems } = readQuestions('Whose laugh?\tA test robot\tA kettle\tLaugh 1.MP3\nBoth?\tYes\ta.jpg\tb.wav');
  assert.deepEqual([questions.length, questions[0].picture, questions[0].samples], [1, 'laugh 1.mp3', ['A kettle']]);
  assert.deepEqual(problems, [{ row: 2, message: 'Use only one picture or sound' }]);
});
