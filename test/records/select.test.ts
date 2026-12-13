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

const withCost = (runs: readonly Run[], setup: string, task: string, costUsd: number) =>
  runs.map((r) => (r.setup === setup && r.task === task ? { ...r, costUsd } : r));

test('zero-measure: an unresolved ok run with zero cost is probably an infrastructure failure', () => {
  const runs = withCost(pairedRuns(tasks, { failing: ['t2'] }), 'cand', 't2', 0);
  const { problems } = selectComparison(runs, options);
  assert.deepEqual(
    problems.map((p) => p.code),
    ['zero-measure'],
  );
  const message = problems[0]!.message;
  assert.match(message, /^cost_usd is not above 0 on 1 counted run: runs\.jsonl:\d+\. /);
  assert.match(message, /1 unresolved run of them looks like an infrastructure failure/);
  assert.match(message, /give it status "infra_error"/);
  assert.match(message, /switch cost off in the configuration \("measures": \{"cost": "off"\}\)$/);
  const resolvedFree = withCost(pairedRuns(tasks), 'cand', 't2', 0);
  const free = selectComparison(resolvedFree, options).problems[0]!.message;
  assert.ok(!free.includes('infrastructure failure'));
});

test('zero-measure: any counted run with a zero, though each total is positive', () => {
  const some = withCost(pairedRuns(tasks), 'base', 't1', 0);
  const { problems } = selectComparison(some, options);
  assert.deepEqual(
    problems.map((p) => p.code),
    ['zero-measure'],
  );
  assert.match(problems[0]!.message, /cost_usd is not above 0 on 1 counted run/);
  const several = pairedRuns(tasks).map((r) => (r.task === 't1' ? { ...r, costUsd: 0 } : r));
  const message = selectComparison(several, options).problems[0]!.message;
  assert.match(message, /on 2 counted runs: runs\.jsonl:\d+, runs\.jsonl:\d+\./);
  const noTime = pairedRuns(tasks).map((r) => (r.setup === 'base' ? { ...r, wallClockS: 0 } : r));
  const timeProblems = selectComparison(noTime, options).problems;
  assert.deepEqual(
    timeProblems.map((p) => p.code),
    ['zero-measure'],
  );
  assert.match(timeProblems[0]!.message, /^wall_clock_s is not above 0 on 3 counted runs/);
  assert.match(timeProblems[0]!.message, /\("measures": \{"time": "off"\}\)$/);
});

test('zero-measure: locations come in the order of the input', () => {
  const interleaved = pairedRuns(tasks).sort((a, b) => a.task.localeCompare(b.task));
  const zeroed = interleaved.map((r) =>
    r.task === 't1' || r.task === 't3' ? { ...r, costUsd: 0 } : r,
  );
  const lines = selectComparison(zeroed, options)
    .problems[0]!.message.match(/runs\.jsonl:(\d+)/g)!
    .map((l) => zeroed.findIndex((r) => `runs.jsonl:${r.source.line}` === l));
  assert.deepEqual(
    lines,
    [...lines].sort((a, b) => a - b),
  );
  assert.equal(lines.length, 4);
});

test('zero-measure: lists the first locations only', () => {
  const many = pairedRuns(Array.from({ length: 12 }, (_, i) => `t${i}`)).map((r) => ({
    ...r,
    costUsd: 0,
  }));
  const message = selectComparison(many, options).problems[0]!.message;
  assert.match(message, /on 24 counted runs: (runs\.jsonl:\d+, ){9}runs\.jsonl:\d+ and 14 more\./);
});

test('zero-measure: a measure the configuration switches off is not checked', () => {
  const free = pairedRuns(tasks, { failing: ['t2'] }).map((r) => ({ ...r, costUsd: 0 }));
  assert.deepEqual(codes(free), ['error:zero-measure']);
  const off = selectComparison(free, { ...options, switchedOff: ['cost'] });
  assert.deepEqual(off.problems, []);
  assert.deepEqual(off.comparison?.measures, ['resolved', 'time']);
  assert.deepEqual(codes(free, { switchedOff: ['time'] }), ['error:zero-measure']);
  const partial = pairedRuns(tasks).map((r) => (r.task === 't1' ? { ...r, costUsd: null } : r));
  assert.deepEqual(codes(partial), ['error:partial-measure']);
  assert.deepEqual(codes(partial, { switchedOff: ['cost'] }), []);
});

test('zero-measure: no run that reaches the comparison has a zero total', () => {
  const runs = withCost(pairedRuns(tasks), 'base', 't1', 0.000001);
  const { comparison } = selectComparison(runs, options);
  assert.ok(comparison);
  for (const side of ['baseline', 'candidate'] as const) {
    const total = comparison.tasks.flatMap((t) => t[side]).reduce((n, r) => n + r.costUsd!, 0);
    assert.ok(total > 0);
  }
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
  assert.match(
    problems[0]!.message,
    /setup "cand": 1 void run and 2 infra_error runs are not counted/,
  );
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

test('mixed-fingerprints: groups with the same run count are listed by fingerprint text, not by line order', () => {
  const withHarness = (order: readonly string[]) =>
    pairedRuns(order).map((r) =>
      r.setup === 'base' ? { ...r, fingerprint: { harness: `h-${r.task}` } } : r,
    );
  const messages = [
    ['t3', 't2', 't1'],
    ['t1', 't2', 't3'],
    ['t2', 't3', 't1'],
  ].map((order) => selectComparison(withHarness(order), options).problems[0]!.message);
  assert.match(messages[0]!, /harness: h-t1 \(1 run\), h-t2 \(1 run\), h-t3 \(1 run\)/);
  assert.deepEqual(messages[1], messages[0]);
  assert.deepEqual(messages[2], messages[0]);
  const { comparison } = selectComparison(withHarness(['t3', 't1', 't2']), {
    ...options,
    allowMixedFingerprints: true,
  });
  assert.deepEqual(
    comparison!.baseline.fingerprints.map((f) => f.fingerprint['harness']),
    ['h-t1', 'h-t2', 'h-t3'],
  );
});

test('mixed-fingerprints: keys such as __proto__ and constructor are plain data', () => {
  const plainFingerprint = (entries: [string, string][]) => {
    const fingerprint = Object.create(null) as Record<string, string>;
    for (const [key, value] of entries) fingerprint[key] = value;
    return fingerprint;
  };
  const runs = pairedRuns(tasks).map((r) =>
    r.setup === 'base' && r.task === 't1'
      ? { ...r, fingerprint: plainFingerprint([['__proto__', 'y']]) }
      : r.setup === 'base' && r.task === 't2'
        ? { ...r, fingerprint: plainFingerprint([['constructor', 'z']]) }
        : r,
  );
  const { problems } = selectComparison(runs, options);
  assert.deepEqual(
    problems.map((p) => p.code),
    ['mixed-fingerprints'],
  );
  assert.match(problems[0]!.message, /__proto__: y \(1 run\), \(absent\) \(2 runs\)/);
  assert.match(problems[0]!.message, /constructor: \(absent\) \(2 runs\), z \(1 run\)/);
  // Ordinary objects, which inherit `constructor`, are read as plain data too.
  const inherited = pairedRuns(tasks).map((r) =>
    r.setup === 'base' && r.task === 't1' ? { ...r, fingerprint: { constructor: 'z' } } : r,
  );
  assert.match(
    selectComparison(inherited, options).problems[0]!.message,
    /constructor: \(absent\) \(2 runs\), z \(1 run\)/,
  );
});

test('setups and tasks named like object members are plain data', () => {
  const names = ['__proto__', 'constructor', 'toString', 'hasOwnProperty'];
  const runs = ['constructor', '__proto__'].flatMap((setup) =>
    names.map((task) => run({ setup, task })),
  );
  const { comparison, problems } = selectComparison(runs, {
    baseline: 'constructor',
    candidate: '__proto__',
  });
  assert.deepEqual(problems, []);
  assert.deepEqual(comparison?.tasks.map((t) => t.task).sort(), [...names].sort());
  assert.ok(comparison?.tasks.every((t) => t.baseline.length === 1 && t.candidate.length === 1));
});

test('selective-reruns: says what the lowest repeat was, and agrees in number', () => {
  const extra = (setup: string, task: string, status?: 'void' | 'infra_error') =>
    run({ setup, task, rep: 2, ...(status ? { status, resolved: null } : {}) });
  const failedThenRerun = (voided: readonly string[]) =>
    pairedRuns(tasks, { failing: ['t1', 't2'] }).map((r) =>
      r.setup === 'base' && voided.includes(r.task)
        ? { ...r, status: 'void' as const, resolved: null }
        : r,
    );
  // Both tasks were unresolved at repeat 1, then rerun.
  const two = [
    ...pairedRuns(tasks, { failing: ['t1', 't2'] }),
    extra('base', 't1'),
    extra('base', 't2'),
  ];
  assert.match(
    selectComparison(two, options).problems[0]!.message,
    /^setup "base": 2 tasks of 3 have extra repeats \(repeat 1: 3 tasks, repeat 2: 2 tasks\), and none of them was resolved at its lowest repeat \(2 unresolved\)\./,
  );
  // One task whose first run was void, which is not "unresolved".
  const one = [...failedThenRerun(['t1']), extra('base', 't1')];
  const message = selectComparison(
    one.filter((r) => !(r.setup === 'base' && r.task === 't2' && r.rep === 2)),
    options,
  ).problems.find((p) => p.code === 'selective-reruns')!.message;
  assert.match(
    message,
    /^setup "base": 1 task of 3 has extra repeats \(.*\), and its lowest repeat was void\./,
  );
  assert.ok(!message.includes('unresolved'));
  const mixed = selectComparison(
    [...failedThenRerun(['t1']), extra('base', 't1'), extra('base', 't2')],
    options,
  ).problems.find((p) => p.code === 'selective-reruns')!.message;
  assert.match(mixed, /\(1 unresolved, 1 void\)/);
});

test('messages agree in number: one run, several runs', () => {
  const one = selectComparison(pairedRuns(tasks), { ...options, switchedOff: [] });
  assert.deepEqual(one.problems, []);
  const voided = excluded(pairedRuns(tasks, { reps: [1, 2] }), 'base', 't1', 2, 'void');
  const [warning] = selectComparison(voided, options).problems;
  assert.equal(warning!.message, 'setup "base": 1 void run and 0 infra_error runs are not counted');
});

test('selection of thousands of tasks is not quadratic', () => {
  const many = Array.from({ length: 5000 }, (_, i) => `task-${i}`);
  const runs = pairedRuns(many, { reps: [1, 2, 3, 4, 5] });
  const started = performance.now();
  const { comparison } = selectComparison(runs, options);
  const seconds = (performance.now() - started) / 1000;
  assert.equal(comparison?.tasks.length, 5000);
  assert.ok(seconds < 2, `selection took ${seconds.toFixed(2)} s`);
});
