import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  exactBinaryTest,
  meanDifference,
  permutationTest,
  type TaskValues,
} from '../../src/stats/index.ts';

const tasks = (rows: readonly (readonly [readonly number[], readonly number[]])[]): TaskValues[] =>
  rows.map(([baseline, candidate]) => ({ baseline, candidate }));

/** Agreement within four Monte Carlo standard errors of the expected p. */
const withinMonteCarlo = (actual: number, expected: number, draws: number, what: string) => {
  const se = Math.sqrt((expected * (1 - expected)) / draws) + 1 / draws;
  assert.ok(Math.abs(actual - expected) <= 4 * se, `${what}: ${actual} vs ${expected}`);
};

const continuous = tasks([
  [
    [1.5, 2.25],
    [3.0, 2.75],
  ],
  [
    [0.5, 1.0],
    [1.25, 2.0],
  ],
  [
    [4.0, 3.5],
    [3.75, 5.5],
  ],
  [
    [2.0, 2.5],
    [1.75, 3.25],
  ],
  [[1.0, 0.75, 1.5], [2.0]],
]);

test('the same label gives the same result; another label or seed draws others', () => {
  const a = permutationTest(continuous, meanDifference, 'quality', { permutations: 500 });
  assert.deepEqual(
    permutationTest(continuous, meanDifference, 'quality', { permutations: 500 }),
    a,
  );
  assert.notDeepEqual(
    permutationTest(continuous, meanDifference, 'cost', { permutations: 500 }),
    a,
  );
  assert.notDeepEqual(
    permutationTest(continuous, meanDifference, 'quality', { permutations: 500, seed: 1 }),
    a,
  );
});

// Expected values: exact fractions over all 1296 relabellings.
test('a small continuous case agrees with full enumeration', () => {
  const r = permutationTest(continuous, meanDifference, 'enumerated');
  assert.equal(r.effect, meanDifference(continuous));
  withinMonteCarlo(r.pLower, 0.9965277777777778, 10000, 'pLower');
  withinMonteCarlo(r.pUpper, 0.0055941358024691355, 10000, 'pUpper');
  assert.ok(Math.abs(r.nullSd - 0.31512784001981725) < 0.01);
});

test('on binary data it agrees with the exact test', () => {
  const cases = [
    '100:110 001:111 110:010 000:100',
    '001:1 000:1 100:1 010:1 000:1 110:1 001:0 111:1',
    '110:0 10:11 0:10 10:110 011:1 00:01 1:00 01:101',
  ].map((spec) =>
    spec.split(' ').map((task): [number[], number[]] => {
      const [b = '', c = ''] = task.split(':');
      return [[...b].map(Number), [...c].map(Number)];
    }),
  );
  for (const [i, rows] of cases.entries()) {
    const exact = exactBinaryTest(tasks(rows));
    const mc = permutationTest(tasks(rows), meanDifference, `binary ${i}`);
    withinMonteCarlo(mc.pLower, exact.pLower, 10000, `case ${i} pLower`);
    withinMonteCarlo(mc.pUpper, exact.pUpper, 10000, `case ${i} pUpper`);
    assert.ok(Math.abs(mc.nullSd - exact.nullSd) < 0.05 * exact.nullSd, `case ${i} nullSd`);
  }
});

test('identical sides give a large p; a clear shift gives the smallest p, never 0', () => {
  const same = tasks(continuous.map((t) => [[...t.baseline], [...t.baseline]]));
  assert.ok(permutationTest(same, meanDifference, 'aa').pTwoSided > 0.5);
  const shifted = tasks(continuous.map((t) => [[...t.baseline], t.candidate.map((v) => v + 10)]));
  const r = permutationTest(shifted, meanDifference, 'shift', { permutations: 999 });
  assert.equal(r.pUpper, 1 / 1000);
  assert.equal(r.pTwoSided, 2 / 1000);
  assert.equal(r.pLower, 1);
});

test('a draw that reproduces the observed labelling counts as equal despite rounding', () => {
  // Four equally likely labellings; the observed one is the largest, so pUpper = 1/4.
  const r = permutationTest(tasks([[[0.2, 0.3, 0.1], [0.7]]]), meanDifference, 'ties');
  withinMonteCarlo(r.pUpper, 0.25, 10000, 'pUpper');
});

test('a non-finite statistic or empty input throws RangeError', () => {
  assert.throws(() => permutationTest(continuous, () => NaN, 'nan'), RangeError);
  assert.throws(() => permutationTest([], meanDifference, 'empty'), RangeError);
});
