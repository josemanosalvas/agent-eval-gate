import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bettingEvidence, bettingLowerBound, prng, seedFor } from '../../src/stats/index.ts';

const repeat = (n: number, value: number): number[] => new Array<number>(n).fill(value);
const bound = (diffs: readonly number[]) => Number(bettingLowerBound(diffs, 0.025).toFixed(3));

test('lower bounds at level 0.025 for reference sets of differences', () => {
  assert.equal(bound([...repeat(40, 0), ...repeat(4, -1)]), -0.275);
  assert.equal(bound(repeat(10, 0)), -0.403);
  assert.equal(bound(repeat(44, 0)), -0.113);
  assert.equal(bound(repeat(100, 0)), -0.052);
  assert.equal(bound([...repeat(450, 0), ...repeat(25, 1), ...repeat(25, -1)]), -0.046);
});

test('104 ties are the fewest that show a margin of 0.05 at E ≥ 40', () => {
  assert.ok(bettingEvidence(repeat(103, 0), -0.05) < 40);
  assert.ok(bettingEvidence(repeat(104, 0), -0.05) >= 40);
});

test('the bound does not depend on the order of the tasks', () => {
  const r = prng(5);
  const diffs = Array.from({ length: 60 }, () => Math.round(r() * 4 - 2) / 2);
  const reversed = diffs.toReversed();
  // The fixed grid makes the order irrelevant up to rounding.
  assert.ok(Math.abs(bettingLowerBound(diffs, 0.025) - bettingLowerBound(reversed, 0.025)) < 1e-12);
  const evidence = bettingEvidence(diffs, -0.1);
  assert.ok(Math.abs(bettingEvidence(reversed, -0.1) / evidence - 1) < 1e-12);
});

test('n differences of 0 at μ0 = −m give the closed form (1/100) Σ_g (1 + (g/100) m/(1 − m))^n', () => {
  for (const n of [1, 5, 44, 104, 300]) {
    for (const m of [0.01, 0.05, 0.2, 0.5]) {
      let sum = 0;
      for (let g = 1; g <= 100; g++) sum += (1 + ((g / 100) * m) / (1 - m)) ** n;
      const expected = sum / 100;
      const actual = bettingEvidence(repeat(n, 0), -m);
      assert.ok(
        Math.abs(actual / expected - 1) < 1e-9,
        `n = ${n}, m = ${m}: ${actual} vs ${expected}`,
      );
    }
  }
});

test('coverage: with a true mean of exactly −0.05, E ≥ 40 in at most 2.5% of simulated sets', () => {
  const rnd = prng(seedFor('betting coverage'));
  const mean = (p: number) => {
    let wins = 0;
    for (let j = 0; j < 3; j++) if (rnd() < p) wins++;
    return wins / 3;
  };
  const sets = 2000;
  let shown = 0;
  for (let s = 0; s < sets; s++) {
    const diffs = Array.from({ length: 44 }, () => mean(0.55) - mean(0.6));
    if (bettingEvidence(diffs, -0.05) >= 40) shown++;
  }
  assert.ok(shown / sets <= 0.025, `${shown} of ${sets} sets showed non-inferiority`);
});

test('the evidence falls as μ0 rises, and the bound is −1 when every difference is −1', () => {
  const diffs = [0, 0.5, -0.5, 1, 0, -1, 0.25];
  let last = Infinity;
  for (const mu0 of [-0.9, -0.5, -0.1, 0, 0.3, 0.8]) {
    const e = bettingEvidence(diffs, mu0);
    assert.ok(e <= last, `E(${mu0}) = ${e} after ${last}`);
    last = e;
  }
  assert.equal(bettingLowerBound(repeat(20, -1), 0.025), -1);
  assert.ok(bettingLowerBound(repeat(200, 1), 0.025) > 0.9);
});

test('a RangeError for no differences, values outside [−1, 1], or a bad μ0 or level', () => {
  assert.throws(() => bettingLowerBound([], 0.025), RangeError);
  assert.throws(() => bettingLowerBound([0, 1.5], 0.025), RangeError);
  assert.throws(() => bettingLowerBound([Number.NaN], 0.025), RangeError);
  assert.throws(() => bettingLowerBound([0], 0), RangeError);
  assert.throws(() => bettingEvidence([0], -1), RangeError);
  assert.throws(() => bettingEvidence([0], 1), RangeError);
});

test('evidence and bound are never NaN for differences containing −1', () => {
  const sets = [[-1], [-1, -1, -1], [-1, 0, 1], [...repeat(10, -1), ...repeat(10, 1)]];
  for (const diffs of sets) {
    for (let i = -99; i <= 99; i++) {
      const mu0 = i / 100;
      assert.ok(!Number.isNaN(bettingEvidence(diffs, mu0)), `E(${mu0}) of ${diffs.length} tasks`);
    }
    for (const a of [0.001, 0.025, 0.5]) {
      assert.ok(!Number.isNaN(bettingLowerBound(diffs, a)), `bound at ${a}`);
    }
  }
});
