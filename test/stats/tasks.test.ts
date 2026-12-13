import assert from 'node:assert/strict';
import { test } from 'node:test';
import { logRatioOfTotals, meanDifference } from '../../src/stats/index.ts';

test('meanDifference averages repeats within a task, then tasks', () => {
  const tasks = [
    { baseline: [1, 0, 0], candidate: [1] },
    { baseline: [0], candidate: [1, 0] },
  ];
  assert.equal(meanDifference(tasks), (1 - 1 / 3 + 0.5) / 2);
});

test('logRatioOfTotals is the log of the ratio of summed task means', () => {
  const tasks = [
    { baseline: [1, 3], candidate: [3] },
    { baseline: [8], candidate: [6, 6] },
  ];
  assert.equal(logRatioOfTotals(tasks), Math.log(9 / 10));
  assert.throws(() => logRatioOfTotals([{ baseline: [0], candidate: [1] }]), RangeError);
});

test('empty input, an empty side and a non-finite statistic throw RangeError', () => {
  for (const f of [meanDifference, logRatioOfTotals]) {
    assert.throws(() => f([]), RangeError);
    assert.throws(() => f([{ baseline: [], candidate: [1] }]), RangeError);
    assert.throws(() => f([{ baseline: [1], candidate: [] }]), RangeError);
    assert.throws(() => f([{ baseline: [1], candidate: [Infinity] }]), RangeError);
  }
});
