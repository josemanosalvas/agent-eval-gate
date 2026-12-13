import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readRuns } from '../../src/records/index.ts';
import { plain, readLines } from './helpers.ts';

const good = { setup: 'cand', task: 'example__repo-1', rep: 2, resolved: true };

test('reads a neutral record: defaults, nulls as absent, stringified fingerprint', () => {
  const { runs, problems, file } = readLines([
    '',
    {
      schema: 'agent-eval-gate/run@1',
      ...good,
      status: 'ok',
      cost_usd: 0.61,
      wall_clock_s: 290,
      tests_broken: 0,
      quality: 7.5,
      fingerprint: { harness: 'pi@1.7.0', thinking: 'high', runs: 3, dirty: false },
    },
    '   ',
    {
      ...good,
      resolved: false,
      cost_usd: null,
      wall_clock_s: null,
      tests_broken: null,
      quality: null,
      fingerprint: null,
    },
  ]);
  assert.deepEqual(problems, []);
  assert.deepEqual(plain(runs), [
    {
      setup: 'cand',
      task: 'example__repo-1',
      rep: 2,
      status: 'ok',
      resolved: true,
      costUsd: 0.61,
      wallClockS: 290,
      testsBroken: 0,
      quality: 7.5,
      fingerprint: { harness: 'pi@1.7.0', thinking: 'high', runs: '3', dirty: 'false' },
      source: { file, line: 2 },
    },
    {
      setup: 'cand',
      task: 'example__repo-1',
      rep: 2,
      status: 'ok',
      resolved: false,
      costUsd: null,
      wallClockS: null,
      testsBroken: null,
      quality: null,
      fingerprint: {},
      source: { file, line: 4 },
    },
  ]);
});

test('resolved is required for ok runs and dropped for the others', () => {
  const { runs, problems, file } = readLines([
    { setup: 'a', task: 't', rep: 1 },
    { setup: 'a', task: 't', rep: 2, status: 'void', resolved: true },
    { setup: 'a', task: 't', rep: 3, status: 'infra_error' },
  ]);
  assert.deepEqual(
    problems.map((p) => p.message),
    [`${file}:1: resolved: required when status is ok`],
  );
  assert.deepEqual(
    runs.map((r) => [r.status, r.resolved]),
    [
      ['void', null],
      ['infra_error', null],
    ],
  );
});

test('every bad line is a problem "<file>:<line>: <field path>: <what>", and reading goes on', () => {
  const { runs, problems, file } = readLines([
    { ...good, rep: 0 },
    '{"setup": ',
    good,
    [1, 2],
    { ...good, cost_usd: -1, wall_clock_s: 0, tests_broken: 1.5, status: 'broken' },
    { ...good, fingerprint: { harness: { nested: 'secret-value' } } },
    { ...good, setup: '' },
  ]);
  assert.equal(runs.length, 1);
  assert.ok(problems.every((p) => p.severity === 'error'));
  const messages = problems.map((p) => p.message);
  assert.match(messages[0]!, new RegExp(`^${file}:1: rep: .*\\(got 0\\)$`));
  assert.equal(messages[1], `${file}:2: $: not valid JSON`);
  assert.match(messages[2]!, new RegExp(`^${file}:4: \\$: `));
  for (const field of ['cost_usd', 'wall_clock_s', 'tests_broken', 'status']) {
    assert.ok(
      messages.some((m) => m.startsWith(`${file}:5: ${field}: `)),
      field,
    );
  }
  assert.match(
    messages.find((m) => m.startsWith(`${file}:5: cost_usd`))!,
    /\(got -1\)$/,
  );
  assert.match(
    messages.find((m) => m.startsWith(`${file}:6:`))!,
    /^.*:6: fingerprint\.harness: must be a string, number or boolean$/,
  );
  assert.match(messages.at(-1)!, /:7: setup: .*\(got ""\)$/);
});

test('the record is closed: an unknown key is an error naming the key, not its value', () => {
  const { runs, problems, file } = readLines([{ ...good, cost: 0.4, note: 'private-text' }]);
  assert.deepEqual(runs, []);
  assert.deepEqual(
    problems.map((p) => p.message),
    [`${file}:1: cost: unknown field`, `${file}:1: note: unknown field`],
  );
});

test('messages carry no record content beyond the field and its scalar value', () => {
  const { problems } = readLines([
    { ...good, task: { id: 'private-text' }, fingerprint: ['private-text'] },
  ]);
  assert.ok(problems.length > 0);
  assert.ok(problems.every((p) => !p.message.includes('private-text')));
});

test('a schema other than the two known ones is an error naming the supported schemas', () => {
  const { problems, file } = readLines([
    { ...good, schema: 'other/thing@2' },
    { ...good, schema: 7 },
  ]);
  assert.equal(problems.length, 2);
  assert.match(
    problems[0]!.message,
    new RegExp(
      `^${file}:1: schema: unsupported schema "other/thing@2"; supported: agent-eval-gate/run@1, plan-execute-evals/sbp-result@1$`,
    ),
  );
  assert.match(problems[1]!.message, /:2: schema: unsupported schema of type number; supported: /);
});

test('identical problems are capped at ten, then summarised', () => {
  const lines = Array.from({ length: 25 }, () => ({ ...good, rep: 0 }));
  const { problems, file } = readLines(lines);
  assert.equal(problems.length, 11);
  assert.equal(problems[9]!.message.startsWith(`${file}:10: rep: `), true);
  assert.match(problems[10]!.message, new RegExp(`^${file}: and 15 more like rep: `));
});

test('an unreadable file is a problem', () => {
  const { runs, problems } = readRuns(['missing/runs.jsonl']);
  assert.deepEqual(runs, []);
  assert.deepEqual(problems, [
    {
      severity: 'error',
      code: 'unreadable-file',
      message: 'missing/runs.jsonl: cannot read the file (ENOENT)',
    },
  ]);
});

test('a UTF-8 byte order mark at the start of a file is not part of the first line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'records-'));
  try {
    const file = join(dir, 'runs.jsonl');
    const lines = [JSON.stringify(good), JSON.stringify({ ...good, rep: 3 })].join('\n');
    writeFileSync(file, `\uFEFF${lines}\n`);
    const { runs, problems } = readRuns([file]);
    assert.deepEqual(problems, []);
    assert.deepEqual(
      runs.map((r) => [r.rep, r.source.line]),
      [
        [2, 1],
        [3, 2],
      ],
    );
    writeFileSync(file, `\uFEFF\uFEFF${lines}\n`);
    assert.match(readRuns([file]).problems[0]!.message, /:1: \$: not valid JSON$/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a fingerprint key such as __proto__ is kept as plain data', () => {
  const line = `{"setup":"s","task":"t","rep":1,"resolved":true,"fingerprint":{"__proto__":"y","constructor":3,"toString":true}}`;
  const { runs, problems } = readLines([line, { ...good, fingerprint: {} }]);
  assert.deepEqual(problems, []);
  assert.deepEqual(Object.keys(runs[0]!.fingerprint), ['__proto__', 'constructor', 'toString']);
  assert.equal(runs[0]!.fingerprint['__proto__'], 'y');
  assert.equal(runs[0]!.fingerprint['constructor'], '3');
  assert.equal(Object.getPrototypeOf(runs[0]!.fingerprint), null);
  assert.equal(runs[1]!.fingerprint['constructor'], undefined);
  assert.equal(runs[1]!.fingerprint['__proto__'], undefined);
});

test('the value of a __proto__ fingerprint key is validated like any other', () => {
  const line = `{"setup":"s","task":"t","rep":1,"resolved":true,"fingerprint":{"__proto__":{"a":1}}}`;
  const { runs, problems, file } = readLines([line]);
  assert.deepEqual(runs, []);
  assert.deepEqual(
    problems.map((p) => p.message),
    [`${file}:1: fingerprint.__proto__: must be a string, number or boolean`],
  );
});
