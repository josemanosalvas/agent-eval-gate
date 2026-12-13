import assert from 'node:assert/strict';
import { test } from 'node:test';
import { holm, normalQuantile, smallestDetectableEffect } from '../../src/stats/index.ts';

test('normalQuantile matches known values', () => {
  const known: [number, number][] = [
    [0.975, 1.959963984540054],
    [0.8, 0.8416212335729143],
    [0.5, 0],
    [0.999, 3.090232306167813],
    [1e-10, -6.361340902404056],
  ];
  for (const [p, z] of known) assert.ok(Math.abs(normalQuantile(p) - z) < 1e-12, `${p}`);
  assert.ok(Math.abs(normalQuantile(0.025) + normalQuantile(0.975)) < 1e-15);
  assert.throws(() => normalQuantile(0), RangeError);
  assert.throws(() => normalQuantile(1), RangeError);
});

test('smallestDetectableEffect is (z_{1−α/2} + z_power) · nullSd', () => {
  assert.ok(Math.abs(smallestDetectableEffect(1, 0.05) - 2.801585218) < 1e-9);
  assert.ok(
    Math.abs(smallestDetectableEffect(0.1, 0.05, 0.9) - 0.1 * (1.959964 + 1.281552)) < 1e-6,
  );
});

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
