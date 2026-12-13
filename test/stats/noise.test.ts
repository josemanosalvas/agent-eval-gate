import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  meanDifference,
  noiseBand,
  normalQuantile,
  prng,
  type TaskValues,
} from '../../src/stats/index.ts';

const constant = () => 1;
const runs = (kb: number, kc: number): TaskValues => ({
  baseline: Array.from({ length: kb }, (_, i) => i % 2),
  candidate: Array.from({ length: kc }, () => 0),
});

test('uncalibrated (null) when any task has a single baseline run', () => {
  assert.equal(noiseBand([runs(4, 4), runs(1, 4)], meanDifference, 'resolved'), null);
});

test('deterministic for a label; another label draws other half-samples', () => {
  const r = prng(3);
  const tasks = Array.from({ length: 30 }, () => ({
    baseline: Array.from({ length: 4 }, () => r()),
    candidate: [r()],
  }));
  const a = noiseBand(tasks, meanDifference, 'quality', { draws: 1000 });
  assert.deepEqual(noiseBand(tasks, meanDifference, 'quality', { draws: 1000 }), a);
  assert.notDeepEqual(noiseBand(tasks, meanDifference, 'cost', { draws: 1000 }), a);
  const otherCandidate = tasks.map((t) => ({
    baseline: t.baseline,
    candidate: [(t.candidate[0] ?? 0) + 5],
  }));
  assert.deepEqual(noiseBand(otherCandidate, meanDifference, 'quality', { draws: 1000 }), a);
});

test('half-sample size and scaling to the comparison run counts', () => {
  const band = (rows: TaskValues[]) => noiseBand(rows, constant, 'scale', { draws: 10 });
  // kb = kc = 4, h = 2: √((1/4 + 1/4) / (2/2)).
  assert.deepEqual(band([runs(4, 4), runs(4, 4)]), Math.sqrt(0.5));
  // kb = 3, kc = 1, h = 1: √((1 + 1/3) / 2).
  assert.deepEqual(band([runs(3, 1), runs(3, 1)]), Math.sqrt(2 / 3));
  // kb = 4, kc = 1 or 2: mean 1/kc = 3/4, mean 1/kb = 1/4, h = 2: factor 1.
  assert.deepEqual(band([runs(4, 1), runs(4, 2)]), 1);
  // h = 2 comes from the smallest baseline run count: √((1/5 + (1/5 + 1/7) / 2) / (2/2)).
  assert.ok(
    Math.abs((band([runs(5, 5), runs(7, 5)]) ?? 0) - Math.sqrt(0.2 + (1 / 5 + 1 / 7) / 2)) < 1e-12,
  );
});

test('Bernoulli repeats: close to the analytic 95% bound of the difference of k-run means', () => {
  // 400 tasks with known success probabilities and k = 4 runs per side. The
  // analytic bound is z_0.975 · √(Σ 2 p(1−p)/k) / n. Tolerance 10% relative:
  // the band estimates each task's variance from its 4 baseline runs.
  const r = prng(11);
  const ps = Array.from({ length: 400 }, (_, i) => [0.1, 0.3, 0.5, 0.7, 0.9][i % 5] ?? 0);
  const tasks = ps.map((p) => ({
    baseline: Array.from({ length: 4 }, () => (r() < p ? 1 : 0)),
    candidate: [0, 0, 0, 0],
  }));
  const analytic =
    (normalQuantile(0.975) * Math.sqrt(ps.reduce((a, p) => a + (2 * p * (1 - p)) / 4, 0))) / 400;
  const result = noiseBand(tasks, meanDifference, 'resolved', { draws: 2000 });
  assert.ok(result !== null);
  assert.ok(Math.abs(result / analytic - 1) < 0.1, `${result} vs ${analytic}`);
});
