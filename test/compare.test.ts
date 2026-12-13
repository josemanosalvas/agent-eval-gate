import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare, gatePassed } from '../src/compare.ts';
import type { Config } from '../src/config.ts';
import type { Measure } from '../src/records/index.ts';
import type { MeasureRow } from '../src/result.ts';
import { exactBinaryTest } from '../src/stats/index.ts';
import { comparison, noise, type Spec } from './helpers.ts';

const TASKS = 12;

/** Cost of task `t` for the baseline. */
const baseCost = (t: number) => 1 + t * 0.1;

const analyze = (spec: Partial<Spec>, config: Config = {}) =>
  compare(comparison({ tasks: TASKS, ...spec }), config);

function rowOf(result: ReturnType<typeof compare>, measure: Measure): MeasureRow {
  const row = result.rows.find((r) => r.measure === measure);
  assert.ok(row, `no row for ${measure}`);
  return row;
}

const cheaper = { cost: (t: number, side: string) => baseCost(t) * (side === 'base' ? 1 : 0.6) };
/** The candidate loses two tasks the baseline resolves. */
const losesTwo = { resolved: (t: number, side: string) => side === 'base' || t >= 2 };

test('a quality measure that moved better gives better', () => {
  const result = analyze({ resolved: (t, side) => side === 'cand' || t >= 9 });
  const resolved = rowOf(result, 'resolved');
  assert.equal(resolved.moved, 'better');
  assert.equal(resolved.method, 'exact');
  assert.equal(result.verdict, 'better');
  assert.match(
    result.reasons[0] ?? '',
    /^resolved: moved better, \+75\.0 pts \(p 0\.004, bootstrap 95% interval/,
  );
});

test('a quality measure that moved worse gives worse', () => {
  const result = analyze({ resolved: (t, side) => side === 'base' || t >= 9 });
  assert.equal(rowOf(result, 'resolved').moved, 'worse');
  assert.equal(result.verdict, 'worse');
});

test('tests_broken is better when lower', () => {
  const fewer = analyze({ testsBroken: (t, side) => (side === 'base' ? 2 + t * 0.1 : t * 0.1) });
  assert.equal(rowOf(fewer, 'tests_broken').moved, 'better');
  assert.equal(fewer.verdict, 'better');
  const more = analyze({ testsBroken: (t, side) => (side === 'base' ? t * 0.1 : 2 + t * 0.1) });
  assert.equal(rowOf(more, 'tests_broken').moved, 'worse');
  assert.equal(more.verdict, 'worse');
});

test('cost that moved better with every quality measure non-inferior gives better and says why', () => {
  // 104 tasks without a difference are the fewest that exclude a drop of 5 points.
  const result = analyze({ tasks: 150, ...cheaper });
  const cost = rowOf(result, 'cost');
  assert.equal(cost.moved, 'better');
  assert.ok(Math.abs(cost.change - -0.4) < 1e-9, 'the change is ratio − 1');
  assert.ok(Math.abs(cost.statistic - Math.log(0.6)) < 1e-9);
  assert.equal(result.verdict, 'better');
  assert.deepEqual(result.reasons.slice(1), [
    'cost: moved better, −40.0% (p <0.001, bootstrap 95% interval [−40.0, −40.0]).',
    'Better: cost moved better, and resolved is shown non-inferior: a drop of more than 3.5 pts is excluded, within the margin of 5.0 pts.',
  ]);
  const resolved = rowOf(result, 'resolved');
  assert.equal(resolved.margin, 0.05);
  assert.equal(resolved.tolerance, null);
  assert.equal(resolved.nonInferiority?.shown, true);
  assert.ok(Math.abs((resolved.nonInferiority?.bound ?? 0) - -0.0349) < 1e-4);
  assert.equal(cost.margin, null);
  assert.equal(cost.tolerance, null);
  assert.equal(cost.nonInferiority, null);
});

test('ten ties do not show non-inferiority: cost alone does not make the verdict better', () => {
  const result = analyze({ tasks: 10, ...cheaper });
  assert.equal(rowOf(result, 'cost').moved, 'better');
  assert.deepEqual(rowOf(result, 'resolved').interval, [0, 0]);
  assert.equal(rowOf(result, 'resolved').nonInferiority?.shown, false);
  assert.equal(result.verdict, 'different');
  assert.equal(
    result.reasons.at(-1),
    'Not better: cost moved better, but resolved is not shown non-inferior: a drop of up to 40.3 pts cannot be excluded (margin 5.0 pts).',
  );
});

test('cost that moved better without non-inferior quality gives different and names the margin', () => {
  const result = analyze({ ...cheaper, ...losesTwo });
  assert.equal(rowOf(result, 'cost').moved, 'better');
  assert.equal(rowOf(result, 'resolved').moved, null);
  assert.equal(result.verdict, 'different');
  const why = result.reasons.find((r) => r.startsWith('Not better:'));
  assert.match(
    why ?? '',
    /^Not better: cost moved better, but resolved is not shown non-inferior: a drop of up to \d+\.\d pts cannot be excluded \(margin 5\.0 pts\)\.$/,
  );
});

test('a margin from the configuration decides non-inferiority', () => {
  const spec = { ...cheaper, ...losesTwo };
  assert.equal(analyze(spec, { measures: { resolved: { margin: 0.5 } } }).verdict, 'different');
  const lenient = analyze(spec, { measures: { resolved: { margin: 0.9 } } });
  assert.equal(lenient.verdict, 'better');
  assert.equal(rowOf(lenient, 'resolved').margin, 0.9);
});

test('quality without a margin blocks the cost route and names the key that opens it', () => {
  const quality = (t: number, side: string) =>
    t / 100 + (side === 'base' ? 0 : 0.001 * ((t % 3) - 1));
  const spec = { tasks: 150, ...cheaper, quality };
  const result = analyze(spec);
  assert.equal(result.verdict, 'different');
  assert.equal(rowOf(result, 'quality').margin, null);
  assert.equal(rowOf(result, 'quality').nonInferiority?.shown, false);
  assert.equal(
    result.reasons.at(-1),
    'Not better: cost moved better, but quality has no margin, so it cannot be shown non-inferior; set measures.quality.margin to allow a cost or time gain to make the verdict better.',
  );
  const declared = analyze(spec, { measures: { quality: { margin: 0.05 } } });
  assert.equal(declared.verdict, 'better');
  assert.equal(
    declared.reasons.at(-1),
    'Better: cost moved better, and quality is shown non-inferior: the low end of its bootstrap 95% interval is 0.000, at or above the margin of −0.050.',
  );
});

test('a bound that rounds to its margin is printed with the decimals that tell them apart', () => {
  const quality = (t: number, side: string) => (side === 'base' ? 0.5 : t === 0 ? 0.499 : 0.5);
  const result = analyze(
    { tasks: 150, ...cheaper, quality },
    { measures: { quality: { margin: 0 } } },
  );
  assert.equal(result.verdict, 'different');
  assert.equal(
    result.reasons.at(-1),
    'Not better: cost moved better, but quality is not shown non-inferior: the low end of its bootstrap 95% interval is −0.00002, below the margin of 0.00000.',
  );
});

test('a resolved margin of 1 or more is refused, also through the library', () => {
  assert.throws(
    () => analyze(cheaper, { measures: { resolved: { margin: 5 } } }),
    (error: unknown) =>
      error instanceof RangeError && /resolved\.margin: must be below 1/.test(error.message),
  );
  assert.throws(() => analyze(cheaper, { alpha: 0.5 }), RangeError);
});

test('detectable is empty for resolved when no result could pass or it would be 100 points', () => {
  assert.equal(rowOf(analyze({ tasks: 10 }), 'resolved').detectable, null);
  const one = compare(
    comparison({ tasks: 1, resolved: (_, side) => side === 'base', cost: cheaper.cost }),
    {},
  );
  assert.equal(rowOf(one, 'resolved').detectable, null);
  assert.notEqual(rowOf(one, 'cost').detectable, null);
  const four = analyze({ tasks: 44, resolved: (t, side) => t >= 4 || side === 'base' });
  assert.equal(rowOf(four, 'resolved').pMin, 0.125);
  assert.equal(rowOf(four, 'resolved').detectable, null);
  const many = analyze({ tasks: 40, resolved: (t, side) => (t < 20 ? side === 'base' : true) });
  assert.ok((rowOf(many, 'resolved').detectable ?? 1) < 1);
});

test('detectable is empty for any measure whose detectable change is 0', () => {
  const same = analyze({ quality: () => 0.7, cost: cheaper.cost, time: () => 60 });
  assert.equal(rowOf(same, 'quality').detectable, null);
  assert.equal(rowOf(same, 'time').detectable, null);
  assert.notEqual(rowOf(same, 'cost').detectable, null);
});

test('a cost increase beyond a declared tolerance gives worse', () => {
  const result = analyze(
    { cost: (t, side) => baseCost(t) * (side === 'base' ? 1 : 1.4) },
    { measures: { cost: { tolerance: 0.1 } } },
  );
  assert.equal(rowOf(result, 'cost').moved, 'worse');
  assert.equal(result.verdict, 'worse');
  assert.match(
    result.reasons.join('\n'),
    /above the tolerance of \+10\.0%, so the verdict is worse/,
  );
});

test('a cost increase within the tolerance, or without one, does not give worse', () => {
  const rise = (factor: number) => ({
    cost: (t: number, side: string) => baseCost(t) * (side === 'base' ? 1 : factor),
  });
  const within = analyze(rise(1.08), { measures: { cost: { tolerance: 0.1 } } });
  assert.equal(rowOf(within, 'cost').moved, 'worse');
  assert.equal(within.verdict, 'different');
  assert.match(within.reasons.join('\n'), /not above the tolerance of \+10\.0%/);
  const undeclared = analyze(rise(1.4));
  assert.equal(rowOf(undeclared, 'cost').moved, 'worse');
  assert.equal(undeclared.verdict, 'different');
  assert.match(undeclared.reasons.join('\n'), /no tolerance is declared/);
});

test('a cost that moved better does not make the verdict better while time moved worse', () => {
  const result = analyze({
    ...cheaper,
    time: (t, side) => (60 + t) * (side === 'base' ? 1 : 2),
  });
  assert.equal(rowOf(result, 'cost').moved, 'better');
  assert.equal(rowOf(result, 'time').moved, 'worse');
  assert.equal(result.verdict, 'different');
  assert.ok(result.reasons.includes('Not better: cost moved better, but time moved worse.'));
});

test('identical setups give different with nothing moved', () => {
  const result = analyze({
    ...cheaper,
    cost: baseCost,
    time: (t) => 60 + t,
    quality: (t) => t / 10,
  });
  assert.equal(result.verdict, 'different');
  assert.ok(result.rows.every((r) => r.moved === null && r.change === 0));
  assert.ok(result.reasons.some((r) => r === 'cost: no change detected.'));
});

test('a measure switched off is left out', () => {
  const spec = { ...cheaper, time: (t: number) => 60 + t };
  assert.deepEqual(
    analyze(spec).rows.map((r) => r.measure),
    ['resolved', 'cost', 'time'],
  );
  const off = analyze(spec, { measures: { time: 'off' } });
  assert.deepEqual(
    off.rows.map((r) => r.measure),
    ['resolved', 'cost'],
  );
});

test('Holm is applied within a family: a p that passes alone fails next to a second measure', () => {
  // Eight tasks the candidate wins, one it loses: exact two-sided p = 20/512.
  const resolved = (t: number, side: string) =>
    t < 8 ? side === 'cand' : t === 8 ? side === 'base' : true;
  const alone = analyze({ resolved }, { measures: { quality: 'off' } });
  assert.ok(Math.abs(rowOf(alone, 'resolved').p - 20 / 512) < 1e-12);
  assert.equal(rowOf(alone, 'resolved').moved, 'better');
  const pair = analyze({ resolved, quality: (t) => t / 10 });
  assert.equal(rowOf(pair, 'resolved').moved, null);
  assert.equal(
    pair.reasons[0],
    'resolved: p 0.039 is below alpha 0.05 alone but not after the Holm correction across the quality measures, so no change is called.',
  );
  // The efficiency family is corrected separately.
  const mixed = analyze({ resolved, cost: baseCost });
  assert.equal(rowOf(mixed, 'resolved').moved, 'better');
});

test('the noise band blocks a change that the test alone would call', () => {
  const result = analyze({
    reps: { base: 4, cand: 4 },
    quality: (t, side, rep) =>
      t * 0.1 + (side === 'base' ? (noise(1, t, side, rep) - 0.5) * 4 : 0.35),
  });
  const quality = rowOf(result, 'quality');
  assert.ok(quality.p < 0.025, `p ${quality.p} would pass Holm`);
  assert.ok(quality.noiseBand !== null && Math.abs(quality.statistic) <= quality.noiseBand);
  assert.equal(quality.moved, null);
  assert.equal(result.verdict, 'different');
  assert.match(
    result.reasons.join('\n'),
    /quality: .* passes the test but lies within the noise band of ±0\.\d+, so it is not called a change\./,
  );
});

test('resolved is undetectable when too few tasks differ', () => {
  const result = analyze({ tasks: 10, resolved: (t, side) => side === 'cand' || t >= 3 });
  const resolved = rowOf(result, 'resolved');
  assert.equal(resolved.pMin, 0.25);
  assert.equal(resolved.informativeTasks, 3);
  assert.equal(resolved.moved, null);
  assert.equal(
    result.reasons[0],
    'resolved: no change detected, and none could have been: only 3 tasks had differing outcomes, so the smallest p any result could reach is 0.250, above alpha 0.05.',
  );
});

test('exact test falls back to permutations when the lattice is too fine', () => {
  const base = comparison({
    tasks: 4,
    reps: { base: 19, cand: 23 },
    resolved: (t, side, rep) => (side === 'base' ? (rep + t) % 3 === 0 : (rep + t) % 4 < 2),
  });
  const baseRuns = [3, 7, 13, 19];
  const candRuns = [5, 11, 17, 23];
  const fine = {
    ...base,
    tasks: base.tasks.map((t, i) => ({
      ...t,
      baseline: t.baseline.slice(0, baseRuns[i]),
      candidate: t.candidate.slice(0, candRuns[i]),
    })),
  };
  const values = fine.tasks.map((t) => ({
    baseline: t.baseline.map((r) => Number(r.resolved)),
    candidate: t.candidate.map((r) => Number(r.resolved)),
  }));
  assert.throws(() => exactBinaryTest(values), /too fine/);
  const row = rowOf(compare(fine, {}), 'resolved');
  assert.equal(row.method, 'permutation');
  assert.equal(row.pMin, null);
  assert.equal(row.informativeTasks, 4);
});

test('without two runs per baseline task the result is uncalibrated and warns', () => {
  const single = analyze({ resolved: () => true });
  assert.equal(single.calibrated, false);
  assert.equal(single.warnings.length, 1);
  assert.match(
    single.warnings[0] ?? '',
    /baseline has too few runs per task to measure run-to-run noise/,
  );
  assert.ok(single.rows.every((r) => r.noiseBand === null));
  const repeated = analyze({
    reps: { base: 2, cand: 2 },
    quality: (t, side, rep) => t + noise(2, t, side, rep),
  });
  assert.equal(repeated.calibrated, true);
  assert.deepEqual(repeated.warnings, []);
  assert.ok(repeated.rows.every((r) => r.noiseBand !== null));
});

test('results are deterministic and do not depend on the other measures present', () => {
  const resolved = (t: number, side: string) => side === 'cand' || t >= 9;
  assert.deepEqual(analyze({ resolved, ...cheaper }), analyze({ resolved, ...cheaper }));
  const alone = rowOf(analyze({ resolved }), 'resolved');
  const together = rowOf(analyze({ resolved, ...cheaper, time: (t) => 60 + t }), 'resolved');
  assert.deepEqual(alone, together);
});

test('the result describes both setups and the run counts', () => {
  const result = analyze({ reps: { base: 3, cand: 1 } });
  assert.deepEqual(result.setups, {
    baseline: { name: 'base', runsPerTask: { min: 3, max: 3 } },
    candidate: { name: 'cand', runsPerTask: { min: 1, max: 1 } },
  });
  assert.equal(result.tasks, TASKS);
  assert.equal(result.alpha, 0.05);
});

test('the gate fails on worse, and on different only with failOn different', () => {
  assert.equal(gatePassed('better', 'different'), true);
  assert.equal(gatePassed('different', 'worse'), true);
  assert.equal(gatePassed('different', 'different'), false);
  assert.equal(gatePassed('worse', 'worse'), false);
});
