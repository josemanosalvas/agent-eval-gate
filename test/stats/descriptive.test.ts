import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bootstrap, fnv1a, mean, prng, round, seedFor, sum } from '../../src/stats/index.ts';

const xs = [0.1, 0.9, 0.35, 0.7, 0.2, 0.55, 0.8, 0.05, 0.6, 0.45];
const m = (s: readonly number[]) => s.reduce((a, b) => a + b, 0) / s.length;

test('bootstrap: same label, same interval; another label draws other resamples', () => {
  assert.deepEqual(bootstrap(xs, m, 'x'), bootstrap(xs, m, 'x'));
  assert.notDeepEqual(
    bootstrap(xs, m, 'x', { resamples: 200 }),
    bootstrap(xs, m, 'y', { resamples: 200 }),
  );
  assert.notDeepEqual(
    bootstrap(xs, m, 'x', { resamples: 200 }),
    bootstrap(xs, m, 'x', { resamples: 200, seed: 1 }),
  );
  assert.equal(bootstrap([1], m, 'x'), null);
});

// Expected values from running the original JavaScript implementation on the same input.
test('fnv1a, prng, seedFor and bootstrap reproduce the original implementation', () => {
  assert.deepEqual(
    [fnv1a(''), fnv1a('a'), fnv1a('resolved/diff')],
    [2166136261, 3826002220, 3949341901],
  );
  assert.deepEqual([seedFor('x'), seedFor('resolved/diff')], [4231625183, 3931309461]);
  assert.equal(seedFor('x', 20261208), seedFor('x'));
  const r = prng(seedFor('stream'));
  assert.deepEqual(
    Array.from({ length: 5 }, () => r()),
    [
      0.7142828525975347, 0.27540010353550315, 0.8783160897437483, 0.9305803140159696,
      0.5441299960948527,
    ],
  );
  assert.deepEqual(bootstrap(xs, m, 'x'), [0.29999999999999993, 0.6399999999999999]);
  assert.deepEqual(
    bootstrap(xs, m, 'y', { resamples: 200 }),
    [0.28500000000000003, 0.6399999999999999],
  );
  assert.deepEqual(bootstrap(xs, m, 'x', { resamples: 999 }), [0.3, 0.63]);
  const pairs: [number, number][] = [
    [1, 0],
    [0.5, 0.5],
    [1, 1],
    [0, 1],
    [0.25, 0],
    [1, 0.75],
    [0, 0],
  ];
  const d = (s: readonly [number, number][]) => m(s.map(([a, b]) => a - b));
  assert.deepEqual(bootstrap(pairs, d, 'pairs'), [-0.35714285714285715, 0.4642857142857143]);
});

test('bootstrap: the level sets the order statistics', () => {
  const [lo50, hi50] = bootstrap(xs, m, 'x', { level: 0.5 }) ?? [NaN, NaN];
  const [lo95, hi95] = bootstrap(xs, m, 'x') ?? [NaN, NaN];
  assert.ok(lo95 < lo50 && lo50 < hi50 && hi50 < hi95);
});

test('sum, mean and round', () => {
  assert.equal(sum([]), 0);
  assert.equal(sum([1, 2, 3.5]), 6.5);
  assert.equal(mean([1, 2, 4, 5]), 3);
  assert.throws(() => mean([]), RangeError);
  assert.equal(round(0.125, 2), 0.13);
  assert.equal(round(-0.125, 2), -0.13);
  assert.equal(round(2.5, 0), 3);
  assert.equal(round(1.23456), 1.2346);
  assert.ok(Object.is(round(-0.00001, 2), 0));
});
