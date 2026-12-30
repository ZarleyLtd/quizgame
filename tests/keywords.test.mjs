import test from 'node:test';
import assert from 'node:assert/strict';
import { hasKeyWords } from '../supabase/functions/_shared/keywords.mjs';

// Made-up questions only: real ones never go in this repo.
const RIGHT = [
  ['Brown', 'Testy Brown'], ['Mr Brown', 'Testy Brown'], ['Chris Marblewood', 'Christopher Marblewood'], ['C. Marblewod', 'Christopher Marblewood'],
  ['I think it was Testy Brown the baker', 'Testy Brown'], ['a big purple teapot', 'Purple teapot'], ['purple', 'Purple teapot'],
  ['Wobble', 'Wobble Ocean'], ['Lake Wobble', 'Wobble'], ['8', '8 legs'], ['12 spoons', '12'], ['spoons', 'spoon'],
  ['Zog', 'Zog (the red planet)'], ['Queen Wobble II', 'Wobble II'], ['jam and toast please', 'Toast and jam'],
];
const WRONG = [
  ['Testy', 'Testy Brown'], ['Louis Brown', 'Testy Brown'], ['teapot', 'Purple teapot'], ['purple kettle', 'Purple teapot'], ['ocean', 'Wobble Ocean'],
  ['Wobbleland', 'North Wobbleland'], ['South Wobbleland', 'North Wobbleland'], ['Wobble', 'Wobble II'], ['legs', '8 legs'], ['9 legs', '8 legs'],
  ['12 or 13', '12'], ['12, 13', '12'], ['red', 'Red, white and blue'], ['jam', 'Toast and jam'], ['Zog or Zig', 'Zog'], ['not Zog', 'Zog'],
  ['Zog/Zig', 'Zog'], ['', 'Zog'], ['the', 'Zog'], ['1946', '1945'],
];

test('an answer with the key words starts off right', () => {
  for (const [text, real] of RIGHT) assert.ok(hasKeyWords(text, real), `"${text}" for "${real}"`);
});

test('part of an answer that could mean something else does not', () => {
  for (const [text, real] of WRONG) assert.ok(!hasKeyWords(text, real), `"${text}" for "${real}"`);
});
