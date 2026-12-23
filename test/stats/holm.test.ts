import assert from 'node:assert/strict';
import { test } from 'node:test';
import { holm } from '../../src/stats/index.ts';

test('holm: step-down rejections in input order', () => {
  assert.deepEqual(holm([0.01, 0.04, 0.03, 0.005], 0.05), [true, false, false, true]);
  assert.deepEqual(holm([0.01, 0.02, 0.03], 0.05), [true, true, true]);
  assert.deepEqual(holm([0.5, 0.001, 0.001], 0.05), [false, true, true]);
  assert.deepEqual(holm([], 0.05), []);
  assert.throws(() => holm([NaN], 0.05), RangeError);
});

test('holm: ties and the single-hypothesis case', () => {
  assert.deepEqual(holm([0.02, 0.02, 0.5], 0.05), [false, false, false]);
  assert.deepEqual(holm([0.025, 0.025], 0.05), [true, true]);
  assert.deepEqual(holm([0.05], 0.05), [true]);
  assert.deepEqual(holm([0.0500001], 0.05), [false]);
});
