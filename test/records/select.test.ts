import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectComparison } from '../../src/records/index.ts';
import type { Run } from '../../src/records/index.ts';
import { pairedRuns, run } from './helpers.ts';

const options = { baseline: 'base', candidate: 'cand' };
const tasks = ['t1', 't2', 't3'];

/** Replaces the run of `setup`, `task` and `rep` by one that does not count. */
function excluded(
  runs: readonly Run[],
  setup: string,
  task: string,
  rep: number,
  status: 'void' | 'infra_error',
): Run[] {
  return runs.map((r) =>
    r.setup === setup && r.task === task && r.rep === rep
      ? { ...r, status, resolved: null, costUsd: null }
      : r,
  );
}

function codes(runs: readonly Run[], extra: Partial<Parameters<typeof selectComparison>[1]> = {}) {
  return selectComparison(runs, { ...options, ...extra }).problems.map(
    (p) => `${p.severity}:${p.code}`,
  );
}

test('a sound comparison: sorted tasks, ok runs by repeat, measures, summaries', () => {
  const runs = [
    ...excluded(pairedRuns(['t2', 't1'], { reps: [2, 1] }), 'base', 't1', 2, 'void'),
    run({ setup: 'other' }),
  ];
  const { comparison, problems } = selectComparison(runs, options);
  assert.deepEqual(
    problems.map((p) => p.code),
    ['excluded-runs'],
  );
  assert.ok(comparison);
  assert.deepEqual(
    comparison.tasks.map((t) => t.task),
    ['t1', 't2'],
  );
  assert.deepEqual(
    comparison.tasks[0]!.baseline.map((r) => r.rep),
    [1],
  );
  assert.deepEqual(
    comparison.tasks[1]!.baseline.map((r) => r.rep),
    [1, 2],
  );
  assert.deepEqual(comparison.measures, ['resolved', 'cost', 'time']);
  assert.deepEqual(comparison.baseline.runs, { ok: 3, void: 1, infraError: 0 });
  assert.deepEqual(comparison.baseline.reps, [1, 2]);
  assert.deepEqual(comparison.candidate.fingerprints, [{ fingerprint: {}, runs: 4 }]);
});

test('unknown-setup: lists the setups present, and rejects the same setup twice', () => {
  const runs = pairedRuns(tasks);
  const missing = selectComparison(runs, { baseline: 'nope', candidate: 'cand' });
  assert.equal(missing.comparison, null);
  assert.equal(missing.problems[0]!.code, 'unknown-setup');
  assert.match(missing.problems[0]!.message, /baseline setup "nope".*setups present: base, cand/);
  assert.deepEqual(codes(runs, { candidate: 'base' }), ['error:unknown-setup']);
  assert.deepEqual(codes(runs), []);
});

test('duplicate-run: two runs share setup, task and repeat', () => {
  const runs = [...pairedRuns(tasks), run({ setup: 'base', task: 't2' })];
  const { problems } = selectComparison(runs, options);
  assert.deepEqual(
    problems.map((p) => p.code),
    ['duplicate-run'],
  );
  assert.match(problems[0]!.message, /t2 repeat 1 \(runs\.jsonl:\d+ and runs\.jsonl:\d+\)/);
});

test('unbalanced-repeats: names the repeats and the tasks that have them', () => {
  const runs = [
    ...pairedRuns(tasks),
    run({ setup: 'base', task: 't1', rep: 2 }),
    run({ setup: 'base', task: 't2', rep: 2 }),
  ];
  const { problems } = selectComparison(runs, options);
  assert.deepEqual(
    problems.map((p) => p.code),
    ['unbalanced-repeats'],
  );
  assert.match(problems[0]!.message, /repeat 1: 3 tasks, repeat 2: 2 tasks/);
  assert.match(problems[0]!.message, /--reps 1/);
});

test('unbalanced-repeats: --reps restricts to repeats every task has', () => {
  const runs = [...pairedRuns(tasks), run({ setup: 'base', task: 't1', rep: 2 })];
  assert.deepEqual(codes(runs, { reps: [1] }), []);
  assert.deepEqual(codes(runs, { reps: [1, 2] }), ['error:unbalanced-repeats']);
});

test('selective-reruns: extra repeats only on tasks unresolved at their lowest repeat', () => {
  const runs = [
    ...pairedRuns(tasks, { failing: ['t1', 't2'] }),
    run({ setup: 'base', task: 't1', rep: 2 }),
    run({ setup: 'base', task: 't2', rep: 2 }),
  ];
  const { problems } = selectComparison(runs, options);
  assert.deepEqual(
    problems.map((p) => p.code),
    ['selective-reruns'],
  );
  assert.match(problems[0]!.message, /bias the comparison.*--reps 1/);
  assert.deepEqual(codes(runs, { reps: [1] }), []);
});

test('selective-reruns: not when a rerun task was resolved at its lowest repeat', () => {
  const runs = [
    ...pairedRuns(tasks, { failing: ['t1'] }),
    run({ setup: 'base', task: 't1', rep: 2 }),
    run({ setup: 'base', task: 't2', rep: 2 }),
  ];
  assert.deepEqual(codes(runs), ['error:unbalanced-repeats']);
});

test('task-mismatch: lists the tasks missing on each side', () => {
  const runs = [
    ...pairedRuns(tasks),
    run({ setup: 'base', task: 'only-base' }),
    run({ setup: 'cand', task: 'only-cand-1' }),
    run({ setup: 'cand', task: 'only-cand-2' }),
  ];
  const { problems } = selectComparison(runs, options);
  assert.deepEqual(
    problems.map((p) => p.code),
    ['task-mismatch'],
  );
  assert.match(
    problems[0]!.message,
    /1 task missing in "cand": only-base; 2 tasks missing in "base": only-cand-1, only-cand-2/,
  );
  assert.deepEqual(codes(pairedRuns(tasks)), []);
});

test('task-mismatch: lists at most ten tasks per side', () => {
  const many = Array.from({ length: 13 }, (_, i) => `x${String(i).padStart(2, '0')}`);
  const runs = [...pairedRuns(tasks), ...many.map((task) => run({ setup: 'base', task }))];
  const message = selectComparison(runs, options).problems[0]!.message;
  assert.match(message, /13 tasks missing in "cand": x00, .*x09 and 3 more/);
});

test('no-valid-run: a task whose runs are all void or infra_error', () => {
  const runs = pairedRuns(tasks).map((r) =>
    r.setup === 'cand' && r.task === 't2'
      ? { ...r, status: 'infra_error' as const, resolved: null }
      : r,
  );
  const { problems } = selectComparison(runs, options);
  assert.deepEqual(
    problems.filter((p) => p.severity === 'error').map((p) => p.code),
    ['no-valid-run'],
  );
  assert.match(problems[0]!.message, /setup "cand": 1 task without a counted \(ok\) run: t2/);
});

test('no-valid-run: the selected repeats leave a setup without runs', () => {
  assert.deepEqual(codes(pairedRuns(tasks), { reps: [5] }).slice(0, 2), [
    'error:no-valid-run',
    'error:no-valid-run',
  ]);
});

test('partial-measure: a measure on some ok runs only is an error; on all or none is fine', () => {
  const some = pairedRuns(tasks).map((r) =>
    r.setup === 'cand' && r.task === 't1' ? { ...r, costUsd: null } : r,
  );
  const { problems } = selectComparison(some, options);
  assert.deepEqual(
    problems.map((p) => p.code),
    ['partial-measure'],
  );
  assert.match(problems[0]!.message, /cost_usd .*3 of 3 in "base"; 2 of 3 in "cand"/);

  const none = pairedRuns(tasks).map((r) => ({ ...r, costUsd: null }));
  const left = selectComparison(none, options);
  assert.deepEqual(left.problems, []);
  assert.deepEqual(left.comparison?.measures, ['resolved', 'time']);

  const all = pairedRuns(tasks).map((r) => ({ ...r, testsBroken: 0, quality: 6.5 }));
  assert.deepEqual(selectComparison(all, options).comparison?.measures, [
    'resolved',
    'tests_broken',
    'quality',
    'cost',
    'time',
  ]);
});

test('partial-measure: runs that do not count are not looked at', () => {
  const runs = excluded(pairedRuns(tasks, { reps: [1, 2] }), 'base', 't1', 2, 'void');
  assert.deepEqual(codes(runs), ['warning:excluded-runs']);
});

test('suspect-infra-failure: an unresolved ok run with zero cost', () => {
  const runs = pairedRuns(tasks, { failing: ['t2'] }).map((r) =>
    r.setup === 'cand' && r.task === 't2' ? { ...r, costUsd: 0 } : r,
  );
  const { problems } = selectComparison(runs, options);
  assert.deepEqual(
    problems.map((p) => p.code),
    ['suspect-infra-failure'],
  );
  assert.match(problems[0]!.message, /mark them status "infra_error": runs\.jsonl:\d+/);
  const resolvedFree = pairedRuns(tasks).map((r) =>
    r.setup === 'cand' && r.task === 't2' ? { ...r, costUsd: 0 } : r,
  );
  assert.deepEqual(codes(resolvedFree), []);
});

test('zero-total: a setup whose cost sums to 0 while cost is in use', () => {
  const free = pairedRuns(tasks).map((r) => (r.setup === 'cand' ? { ...r, costUsd: 0 } : r));
  const { problems } = selectComparison(free, options);
  assert.deepEqual(
    problems.map((p) => p.code),
    ['zero-total'],
  );
  assert.match(problems[0]!.message, /setup "cand": cost_usd sums to 0/);
  const noTime = pairedRuns(tasks).map((r) => (r.setup === 'base' ? { ...r, wallClockS: 0 } : r));
  assert.deepEqual(codes(noTime), ['error:zero-total']);
});

test('mixed-fingerprints: an error with the differing keys and run counts, a warning when allowed', () => {
  const runs = pairedRuns(tasks).map((r) =>
    r.setup === 'base'
      ? { ...r, fingerprint: { model: 'example-model', harness: r.task === 't3' ? 'v2' : 'v1' } }
      : { ...r, fingerprint: { model: 'example-model', harness: 'v1' } },
  );
  const strict = selectComparison(runs, options);
  assert.equal(strict.comparison, null);
  assert.deepEqual(
    strict.problems.map((p) => [p.severity, p.code]),
    [['error', 'mixed-fingerprints']],
  );
  assert.match(strict.problems[0]!.message, /setup "base".*harness: v1 \(2 runs\), v2 \(1 run\)/);
  assert.ok(!strict.problems[0]!.message.includes('model:'));

  const allowed = selectComparison(runs, { ...options, allowMixedFingerprints: true });
  assert.ok(allowed.comparison);
  assert.deepEqual(
    allowed.problems.map((p) => [p.severity, p.code]),
    [['warning', 'mixed-fingerprints']],
  );
  assert.deepEqual(
    allowed.comparison.baseline.fingerprints.map((f) => f.runs),
    [2, 1],
  );
});

test('mixed-fingerprints: a key present on some runs only counts as different', () => {
  const runs = pairedRuns(tasks).map((r) =>
    r.setup === 'base' && r.task === 't1' ? { ...r, fingerprint: { harness: 'v1' } } : r,
  );
  assert.match(
    selectComparison(runs, options).problems[0]!.message,
    /harness: \(absent\) \(2 runs\), v1 \(1 run\)/,
  );
});

test('excluded-runs: a warning with the counts of void and infra_error runs', () => {
  let runs = pairedRuns(tasks, { reps: [1, 2] });
  runs = excluded(runs, 'cand', 't1', 2, 'void');
  runs = excluded(runs, 'cand', 't2', 2, 'infra_error');
  runs = excluded(runs, 'cand', 't3', 2, 'infra_error');
  const { comparison, problems } = selectComparison(runs, options);
  assert.ok(comparison);
  assert.deepEqual(
    problems.map((p) => [p.severity, p.code]),
    [['warning', 'excluded-runs']],
  );
  assert.match(problems[0]!.message, /setup "cand": 1 void and 2 infra_error runs/);
  assert.deepEqual(codes(runs, { reps: [1] }), []);
});

test('every error is reported, not only the first', () => {
  const runs = [
    ...pairedRuns(tasks).filter((r) => !(r.setup === 'cand' && r.task === 't3')),
    run({ setup: 'base', task: 't1', rep: 2 }),
    run({ setup: 'base', task: 't2' }),
  ];
  assert.deepEqual(codes(runs).sort(), [
    'error:duplicate-run',
    'error:task-mismatch',
    'error:unbalanced-repeats',
  ]);
});
