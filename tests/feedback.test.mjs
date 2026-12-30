import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkEdit, checkList, checkReport, checkReview, cleanUrl } from '../supabase/functions/_shared/feedback.mjs';

const good = { kind: 'bug', description: ' It broke ', page: 'play', url: 'https://x.test/play.html?room=TEST&invite=1#top', context: { title: 'a\0b' }, pageText: 'words' };

test('a report is checked and tidied', () => {
  const { report } = checkReport(good);
  assert.equal(report.description, 'It broke'); assert.equal(report.url, 'https://x.test/play.html?room=TEST#top'); assert.equal(report.context.title, 'ab');
  const bad = (x) => checkReport({ ...good, ...x }).problem;
  assert.match(bad({ kind: 'x' }), /Bug or Idea/); assert.match(bad({ description: ' ' }), /Describe/); assert.match(bad({ description: 'x'.repeat(5001) }), /too long/);
  assert.match(bad({ context: { a: 'x'.repeat(30001) } }), /Too much/); assert.match(bad({ images: [1, 2, 3, 4] }), /at most/);
  assert.equal(checkReport({ ...good, context: 'x', url: 'javascript:1' }).report.url, null);
  assert.equal(cleanUrl('https://x.test/submit.html?family=abc'), 'https://x.test/submit.html');
});

test('lists, reviews and corrections', () => {
  assert.equal(checkList({ status: 'all' }).list.status, null); assert.ok(checkList({ status: 'x' }).problem);
  assert.deepEqual(checkReview({ status: 'done', reviewNote: ' ' }).review, { status: 'done', reviewNote: null });
  assert.ok(checkReview({ status: 'duplicate', duplicateOf: 'x' }).problem);
  assert.deepEqual(checkEdit({ kind: 'idea' }, 0).edit, { kind: 'idea' });
  assert.ok(checkEdit({ images: [{ index: 1 }] }, 1).problem); assert.ok(checkEdit({ images: [{ index: 0 }, { index: 0 }] }, 1).problem);
  assert.ok(checkEdit({ addImages: [1] }, 3).problem); assert.ok(checkEdit({ description: '' }, 0).problem);
});

test('the TV pages never load the report button', () => {
  for (const page of ['tv.html', 'tv-test.html']) assert.doesNotMatch(readFileSync(new URL('../' + page, import.meta.url), 'utf8'), /feedback/i);
});
