import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plain, readLines } from './helpers.ts';

interface RowOptions {
  runId?: string;
  arm?: string;
  task?: string;
  rep?: number;
  start?: string;
  end?: string;
  resolved?: boolean;
  gradedAt?: string | null;
  void?: string | null;
  output?: number;
  cost?: number;
  patchBytes?: number;
  versions?: unknown;
  seen?: unknown;
}

function row(o: RowOptions = {}) {
  return {
    schema: 'plan-execute-evals/sbp-result@1',
    run_id: o.runId ?? 'example-1-base-r1',
    arm: o.arm ?? 'base',
    task: o.task ?? 'example__repo-1',
    rep: o.rep ?? 1,
    started_at: o.start ?? '2030-01-01T10:00:00.000Z',
    ended_at: o.end ?? '2030-01-01T10:05:00.000Z',
    ...(o.gradedAt === null ? {} : { graded_at: o.gradedAt ?? '2030-01-01T11:00:00.000Z' }),
    wall_clock_ms: 300000,
    resolved: o.resolved ?? true,
    void: o.void ?? null,
    patch: { bytes: o.patchBytes ?? 100, sha256: 'aaaa' },
    usage: {
      price_table: 'example-prices-1',
      cost_usd_est: o.cost ?? 0.5,
      by_model_phase: [{ phase: 'solo', output: o.output ?? 1000 }],
    },
    benchmark: { name: 'example-bench', commit: 'b'.repeat(40) },
    runner: {
      models: { planner: 'example/model-a', executor: null },
      loop: {
        seen: o.seen ?? [{ phase: 'solo', model: 'example/model-a', thinking: 'high', calls: 3 }],
      },
    },
    variant: {
      bash_guard: 'allowlist',
      planner_prompt: { custom: false, sha256: 'c'.repeat(64) },
      executor_prompt: { custom: false, sha256: 'd'.repeat(64) },
      prompt_version: null,
      env_version: 2,
    },
    versions: o.versions ?? { repo: { commit: 'e'.repeat(40), dirty: false }, pi: '1.0.0' },
  };
}

const infra = (o: RowOptions = {}) =>
  row({ output: 0, cost: 0, patchBytes: 0, resolved: false, ...o });
const retry = { start: '2030-01-01T12:00:00.000Z', end: '2030-01-01T12:05:00.000Z' };

test('maps a row to a run', () => {
  const { runs, problems, file } = readLines([row()]);
  assert.deepEqual(problems, []);
  assert.deepEqual(plain(runs), [
    {
      setup: 'base',
      task: 'example__repo-1',
      rep: 1,
      status: 'ok',
      resolved: true,
      costUsd: 0.5,
      wallClockS: 300,
      testsBroken: null,
      quality: null,
      fingerprint: {
        harness: 'eeeeeeeeeeee',
        pi: '1.0.0',
        planner: 'example/model-a',
        thinking_solo: 'high',
        price_table: 'example-prices-1',
        planner_prompt: 'cccccccccccc',
        executor_prompt: 'dddddddddddd',
        env_version: '2',
        bash_guard: 'allowlist',
        benchmark: 'example-bench',
        benchmark_commit: 'bbbbbbbbbbbb',
      },
      source: { file, line: 1 },
    },
  ]);
});

test('re-grades of one session with the same graded_at: the last row is its grade', () => {
  const { runs, file } = readLines([
    row({ resolved: false }),
    row({ resolved: true, void: 'broke a rule' }),
    row({ resolved: true }),
  ]);
  assert.equal(runs.length, 1);
  assert.deepEqual(
    [runs[0]!.status, runs[0]!.resolved, runs[0]!.source],
    ['ok', true, { file, line: 3 }],
  );
});

test('re-grades of one session: the row with the latest graded_at is its grade', () => {
  const early = row({ resolved: false, gradedAt: '2030-01-01T11:00:00Z' });
  const late = row({ resolved: true, gradedAt: '2030-01-02T11:00:00Z' });
  const other = row({ runId: 'b', task: 'example__repo-2', resolved: false });
  const first = readLines([early, other, late]);
  const swapped = readLines([late, other, early]);
  const summary = (runs: typeof first.runs) =>
    runs.map((r) => [r.task, r.status, r.resolved, r.costUsd]);
  assert.deepEqual(summary(first.runs), [
    ['example__repo-1', 'ok', true, 0.5],
    ['example__repo-2', 'ok', false, 0.5],
  ]);
  assert.deepEqual(summary(swapped.runs), summary(first.runs));
});

test('re-grades: a row without graded_at ranks before one with it, and ties go to the later line', () => {
  const dated = row({ resolved: true, gradedAt: '2030-01-01T11:00:00Z' });
  const undated = row({ resolved: false, gradedAt: null });
  assert.equal(readLines([dated, undated]).runs[0]!.resolved, true);
  assert.equal(readLines([undated, dated]).runs[0]!.resolved, true);
  assert.equal(
    readLines([undated, row({ resolved: true, gradedAt: null })]).runs[0]!.resolved,
    true,
  );
  assert.equal(
    readLines([row({ resolved: true, gradedAt: null }), undated]).runs[0]!.resolved,
    false,
  );
});

test('graded_at must be a date and time', () => {
  const { problems } = readLines([row({ gradedAt: 'yesterday' })]);
  assert.equal(problems.length, 1);
  assert.match(problems[0]!.message, /graded_at: must be a date and time/);
});

test('an infrastructure failure followed by a real session counts the real one', () => {
  const { runs } = readLines([infra(), row({ ...retry, resolved: false })]);
  assert.deepEqual(
    runs.map((r) => [r.status, r.resolved, r.costUsd]),
    [['ok', false, 0.5]],
  );
});

test('an infrastructure failure with no retry is an infra_error run', () => {
  const { runs } = readLines([
    infra(),
    infra({ runId: 'example-2-base-r1', task: 'example__repo-2' }),
  ]);
  assert.deepEqual(
    runs.map((r) => [r.task, r.status, r.resolved]),
    [
      ['example__repo-1', 'infra_error', null],
      ['example__repo-2', 'infra_error', null],
    ],
  );
});

test('zero output tokens alone, or a non-empty patch alone, is not an infrastructure failure', () => {
  const { runs } = readLines([
    row({ output: 0, cost: 0, patchBytes: 5 }),
    row({ runId: 'b', output: 0, cost: 0.1, patchBytes: 0 }),
    row({ runId: 'c', output: 5, cost: 0, patchBytes: 0 }),
  ]);
  assert.deepEqual(
    runs.map((r) => r.status),
    ['ok', 'ok', 'ok'],
  );
});

test('a void row counts as a void run without a resolved value', () => {
  const { runs } = readLines([row({ void: 'broke a rule', resolved: false })]);
  assert.deepEqual([runs[0]!.status, runs[0]!.resolved], ['void', null]);
});

test('a rerun after a real attempt is set aside, even when the attempt failed', () => {
  const { runs } = readLines([row({ resolved: false }), row({ ...retry, resolved: true })]);
  assert.deepEqual(
    runs.map((r) => [r.status, r.resolved]),
    [['ok', false]],
  );
});

test('the first real session counts after several infrastructure failures', () => {
  const { runs } = readLines([
    infra(),
    infra({ start: '2030-01-02T10:00:00.000Z', end: '2030-01-02T10:01:00.000Z' }),
    row({ ...retry, resolved: false }),
  ]);
  assert.deepEqual(
    runs.map((r) => [r.status, r.resolved]),
    [['ok', false]],
  );
});

test('reads both layouts of versions', () => {
  const combined = { repo: { commit: 'a'.repeat(40), dirty: true }, pi: '1.0.0' };
  const split = {
    harness: { repo: 'example-harness', commit: 'b'.repeat(40), dirty: false },
    extension: { repo: 'example-ext', commit: 'c'.repeat(40), dirty: true, prompts: null },
    t3: '0.2.0',
    antigravity: '3.1',
  };
  const { runs, problems } = readLines([
    row({ runId: 'a', versions: combined }),
    row({ runId: 'b', versions: split }),
    row({ runId: 'c', versions: undefined }),
  ]);
  assert.deepEqual(problems, []);
  const keys = ['harness', 'extension', 'pi', 't3', 'antigravity'];
  assert.deepEqual(
    runs.map((r) => keys.map((k) => r.fingerprint[k] ?? null)),
    [
      ['aaaaaaaaaaaa+dirty', null, '1.0.0', null, null],
      ['bbbbbbbbbbbb', 'cccccccccccc+dirty', null, '0.2.0', '3.1'],
      ['eeeeeeeeeeee', null, '1.0.0', null, null],
    ],
  );
});

test('omits fingerprint keys whose source is absent', () => {
  const sparse = {
    ...row(),
    runner: undefined,
    variant: undefined,
    versions: undefined,
    benchmark: null,
  };
  const { runs } = readLines([sparse]);
  assert.deepEqual({ ...runs[0]!.fingerprint }, { price_table: 'example-prices-1' });
});

const planner = { phase: 'planner', model: 'example/model-a', thinking: 'high', calls: 5 };
const executor = (thinking: string) => ({ phase: 'executor', model: 'example/model-b', thinking });
const thinking = (runs: readonly { fingerprint: Readonly<Record<string, string>> }[]) =>
  runs.map((r) => [r.fingerprint['thinking_planner'], r.fingerprint['thinking_executor'] ?? null]);

test('a run that never reached a phase takes the thinking level its arm shows for it', () => {
  const { runs, problems } = readLines([
    row({ runId: 'a', seen: [planner, executor('medium')] }),
    row({ runId: 'b', rep: 2, seen: [planner], resolved: false, patchBytes: 0, cost: 0.03 }),
    row({ runId: 'c', arm: 'other', seen: [planner] }),
  ]);
  assert.deepEqual(problems, []);
  assert.deepEqual(
    runs.map((r) => [r.setup, r.status]),
    [
      ['base', 'ok'],
      ['base', 'ok'],
      ['other', 'ok'],
    ],
  );
  assert.deepEqual(thinking(runs), [
    ['high', 'medium'],
    ['high', 'medium'],
    ['high', null],
  ]);
  assert.deepEqual({ ...runs[1]!.fingerprint }, { ...runs[0]!.fingerprint });
});

test('a phase with two thinking levels in one arm is not filled in', () => {
  const { runs } = readLines([
    row({ runId: 'a', seen: [planner, executor('medium')] }),
    row({ runId: 'b', rep: 2, seen: [planner, executor('high')] }),
    row({ runId: 'c', rep: 3, seen: [planner] }),
  ]);
  assert.deepEqual(thinking(runs), [
    ['high', 'medium'],
    ['high', 'high'],
    ['high', null],
  ]);
});

test('a row missing a field the adapter needs is an error with file and line', () => {
  const { runs, problems, file } = readLines([
    row(),
    { ...row({ runId: 'b' }), usage: { price_table: 'x' }, wall_clock_ms: 'slow' },
    { ...row({ runId: 'c' }), arm: undefined },
  ]);
  assert.equal(runs.length, 1);
  assert.deepEqual(
    problems.map((p) =>
      p.message.replace(file, 'FILE').replace(/: Invalid input.*|: expected.*/, ''),
    ),
    ['FILE:2: wall_clock_ms', 'FILE:2: usage.cost_usd_est', 'FILE:3: arm'],
  );
});

test('fields the adapter does not read are ignored', () => {
  const { runs, problems } = readLines([
    { ...row(), anything: { else: [1, 2] }, runner: { ...row().runner, extra: 1 } },
  ]);
  assert.deepEqual(problems, []);
  assert.equal(runs.length, 1);
});

test('the earliest session by started_at counts, wherever it stands in the file', () => {
  const early = { start: '2030-01-01T10:00:00.000Z', end: '2030-01-01T10:05:00.000Z' };
  const late = { start: '2030-01-01T12:00:00.000Z', end: '2030-01-01T12:05:00.000Z' };
  const lines = [row({ ...early, resolved: false }), row({ ...late, resolved: true })];
  for (const order of [lines, [...lines].reverse()]) {
    const { runs, problems, file } = readLines(order);
    assert.deepEqual(problems, []);
    assert.deepEqual(
      runs.map((r) => [r.status, r.resolved, r.source]),
      [['ok', false, { file, line: order.indexOf(lines[0]!) + 1 }]],
    );
  }
});

test('sessions are ordered as times, not as text', () => {
  // 10:00 at +02:00 is 08:00 UTC, earlier than 09:00Z, though "09" sorts first as text.
  const { runs } = readLines([
    row({ start: '2030-01-01T09:00:00Z', end: '2030-01-01T09:05:00Z', resolved: true }),
    row({ start: '2030-01-01T10:00:00+02:00', end: '2030-01-01T10:05:00+02:00', resolved: false }),
  ]);
  assert.deepEqual(
    runs.map((r) => r.resolved),
    [false],
  );
});

test('an infrastructure failure is set aside whichever line it is on', () => {
  const real = row({ ...retry, resolved: false });
  const down = infra({ start: '2030-01-01T13:00:00.000Z', end: '2030-01-01T13:01:00.000Z' });
  const { runs } = readLines([down, real, infra()]);
  assert.deepEqual(
    runs.map((r) => [r.status, r.resolved, r.costUsd]),
    [['ok', false, 0.5]],
  );
  // With no real session, the latest one stands for the run, whatever the line order.
  const a = infra({ start: '2030-01-01T10:00:00.000Z', end: '2030-01-01T10:01:00.000Z' });
  const b = infra({ start: '2030-01-01T11:00:00.000Z', end: '2030-01-01T11:01:00.000Z' });
  const sources = [
    [a, b],
    [b, a],
  ].map((order) => readLines(order).runs[0]!.source.line);
  assert.deepEqual(sources, [2, 1]);
});

test('sessions that start together are ordered by their first line', () => {
  const same = '2030-01-01T10:00:00.000Z';
  const { runs, file } = readLines([
    row({ start: same, end: '2030-01-01T10:09:00.000Z', resolved: true }),
    row({ start: same, end: '2030-01-01T10:05:00.000Z', resolved: false }),
  ]);
  assert.deepEqual(
    runs.map((r) => [r.resolved, r.source]),
    [[true, { file, line: 1 }]],
  );
});

test('a started_at that is not a time is an invalid record with file and line', () => {
  const lines = ['yesterday', '2030-01-01', '2030-13-45T10:00:00Z', ''].map((start) =>
    row({ start }),
  );
  const { runs, problems, file } = readLines(lines);
  assert.deepEqual(runs, []);
  assert.deepEqual(
    problems.map((p) => p.message.replace(/ \(got .*\)$/, '')),
    [1, 2, 3, 4].map(
      (n) => `${file}:${n}: started_at: must be a date and time such as 2030-01-01T10:00:00Z`,
    ),
  );
});
