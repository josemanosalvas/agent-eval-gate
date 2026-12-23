import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exactBinaryTest, type TaskValues } from '../../src/stats/index.ts';

/** Binary tasks written as 'baseline:candidate' run outcomes, e.g. '110:0 01:11'. */
const binary = (spec: string): TaskValues[] =>
  spec.split(' ').map((task) => {
    const [b = '', c = ''] = task.split(':');
    return { baseline: [...b].map(Number), candidate: [...c].map(Number) };
  });
const swap = (tasks: TaskValues[]): TaskValues[] =>
  tasks.map(({ baseline, candidate }) => ({ baseline: candidate, candidate: baseline }));
const close = (actual: number, expected: number, what: string) =>
  assert.ok(Math.abs(actual - expected) <= 1e-12, `${what}: ${actual} != ${expected}`);

test('worked example: 44 tasks, one run each, 4 discordant all favouring the baseline', () => {
  const spec = [...Array(4).fill('1:0'), ...Array(19).fill('1:1'), ...Array(21).fill('0:0')];
  assert.deepEqual(exactBinaryTest(binary(spec.join(' '))), {
    effect: -4 / 44,
    pLower: 0.0625,
    pUpper: 1,
    pTwoSided: 0.125,
    pMin: 0.125,
    nullSd: 1 / 22,
    informativeTasks: 4,
  });
});

test('pMin is 2 · 0.5^D with D discordant single-run tasks, whatever their direction', () => {
  for (let d = 1; d <= 12; d++) {
    const discordant = Array.from({ length: d }, (_, i) => (i % 3 === 0 ? '0:1' : '1:0'));
    const r = exactBinaryTest(binary([...discordant, '1:1', '0:0', '1:1'].join(' ')));
    assert.equal(r.pMin, Math.min(1, 2 * 0.5 ** d));
    assert.equal(r.informativeTasks, d);
  }
});

// Expected values: exact fractions, by convolution of per-task hypergeometric
// distributions and by full enumeration of within-task relabellings (both agree).
const reference = [
  {
    name: 'balanced, 2 runs per side',
    spec: '10:11 00:10 11:10 01:11 00:01 11:11',
    pLower: 0.96875,
    pUpper: 0.1875,
    pTwoSided: 0.375,
    pMin: 0.0625,
    nullSd: 0.18633899812498247,
    informativeTasks: 5,
  },
  {
    name: 'balanced, 3 runs per side',
    spec: '100:110 001:111 110:010 000:100',
    pLower: 0.9505,
    pUpper: 0.20775,
    pTwoSided: 0.4155,
    pMin: 0.0005,
    nullSd: 0.20749832663314555,
    informativeTasks: 4,
  },
  {
    name: 'kb = 3, kc = 1',
    spec: '110:0 001:1 111:0 010:1 100:0 110:1 000:1 111:1',
    pLower: 0.79443359375,
    pUpper: 0.5,
    pTwoSided: 1,
    pMin: 0.0087890625,
    nullSd: 0.2041241452319315,
    informativeTasks: 7,
  },
  {
    name: 'kb = 3, kc = 1, shifted',
    spec: '001:1 000:1 100:1 010:1 000:1 110:1 001:0 111:1',
    pLower: 0.99853515625,
    pUpper: 0.01953125,
    pTwoSided: 0.0390625,
    pMin: 0.0029296875,
    nullSd: 0.2041241452319315,
    informativeTasks: 7,
  },
  {
    name: 'unequal run counts across tasks',
    spec: '110:0 10:11 0:10 10:110 011:1 00:01 1:00 01:101',
    pLower: 0.6259375,
    pUpper: 0.41572916666666665,
    pTwoSided: 0.8314583333333333,
    pMin: 0.000625,
    nullSd: 0.20833333333333334,
    informativeTasks: 8,
  },
  {
    name: 'unequal run counts across tasks, shifted',
    spec: '001:1 00:11 0:11 01:111 000:1 01:11 0:10 10:111',
    pLower: 1,
    pUpper: 0.00037037037037037035,
    pTwoSided: 0.0007407407407407407,
    pMin: 0.0007407407407407407,
    nullSd: 0.20518453753741886,
    informativeTasks: 8,
  },
];

test('balanced and unequal repeats match exact enumeration of relabellings', () => {
  for (const { name, spec, informativeTasks, ...expected } of reference) {
    const r = exactBinaryTest(binary(spec));
    for (const [key, value] of Object.entries(expected)) {
      close(r[key as keyof typeof expected], value, `${name} ${key}`);
    }
    assert.equal(r.informativeTasks, informativeTasks, name);
  }
});

test('swapping the sides swaps pLower and pUpper and negates the effect', () => {
  for (const { name, spec } of reference) {
    const r = exactBinaryTest(binary(spec));
    const s = exactBinaryTest(swap(binary(spec)));
    close(s.effect, -r.effect, `${name} effect`);
    close(s.pLower, r.pUpper, `${name} pLower`);
    close(s.pUpper, r.pLower, `${name} pUpper`);
    close(s.pMin, r.pMin, `${name} pMin`);
    close(s.nullSd, r.nullSd, `${name} nullSd`);
  }
});

test('all tasks degenerate: p = 1 and no null spread', () => {
  assert.deepEqual(exactBinaryTest(binary('11:1 0:000 1:1')), {
    effect: 0,
    pLower: 1,
    pUpper: 1,
    pTwoSided: 1,
    pMin: 1,
    nullSd: 0,
    informativeTasks: 0,
  });
});

test('a non-binary value, no tasks or an empty side throw RangeError', () => {
  assert.throws(() => exactBinaryTest([{ baseline: [1], candidate: [0.5] }]), RangeError);
  assert.throws(() => exactBinaryTest([]), RangeError);
  assert.throws(() => exactBinaryTest(binary('1:')), RangeError);
});

test('500 tasks with up to 10 runs per side stay normalised; extreme tails may underflow', () => {
  let state = 7;
  const bits = (k: number, p: number) =>
    Array.from({ length: k }, () => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state / 2147483648 < p ? 1 : 0;
    });
  const tasks = Array.from({ length: 500 }, (_, i) => ({
    baseline: bits(i % 17 === 0 ? 9 : 10, (i % 9) / 8),
    candidate: bits(i % 23 === 0 ? 8 : 10, (i % 9) / 8),
  }));
  const r = exactBinaryTest(tasks);
  assert.ok(r.pLower > 0 && r.pUpper > 0 && r.pLower + r.pUpper >= 1 - 1e-9);
  assert.ok(r.pMin < 1e-100 && r.nullSd > 0);
  const shifted = exactBinaryTest(
    tasks.map((t) => ({ ...t, candidate: t.candidate.map(() => 1) })),
  );
  assert.ok(shifted.pUpper < 1e-50 && Math.abs(shifted.pLower - 1) < 1e-9);
});
