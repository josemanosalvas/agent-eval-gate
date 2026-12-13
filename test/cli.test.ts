import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { USAGE, parseCommandLine } from '../src/args.ts';
import { fixed, recordLines, scratch } from './helpers.ts';

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

function run(cwd: string | undefined, ...args: string[]) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    cwd,
    env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined },
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** A directory holding `records.jsonl`, to run in with relative paths. */
function withRecords(t: { after: (fn: () => void) => void }, content: string) {
  const dir = scratch(t);
  writeFileSync(join(dir, 'records.jsonl'), content);
  return dir;
}

const names = ['--baseline', 'base', '--candidate', 'cand'];

test('--version prints the package version', () => {
  assert.deepEqual(run(undefined, '--version'), {
    code: 0,
    stdout: `${manifest.version}\n`,
    stderr: '',
  });
  assert.deepEqual(run(undefined, '-v'), { code: 0, stdout: `${manifest.version}\n`, stderr: '' });
});

test('--help prints usage with the exit-code contract on stdout', () => {
  const result = run(undefined, '--help');
  assert.deepEqual(result, { code: 0, stdout: USAGE, stderr: '' });
  assert.match(result.stdout, /^Usage: agent-eval-gate <records\.jsonl\.\.\.>/);
  assert.match(result.stdout, /2 {2}invalid usage, input or configuration/);
});

test('no arguments exits 2 with usage on stderr only', () => {
  assert.deepEqual(run(undefined), {
    code: 2,
    stdout: '',
    stderr: `agent-eval-gate: missing records file\nagent-eval-gate: missing --baseline\nagent-eval-gate: missing --candidate\n\n${USAGE}`,
  });
});

test('an unknown flag exits 2 with usage on stderr only', () => {
  const result = run(undefined, '--bogus');
  assert.equal(result.code, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /^agent-eval-gate: Unknown option '--bogus'/);
  assert.ok(result.stderr.endsWith(USAGE));
});

test('a passing gate exits 0 and prints the report to stdout', (t) => {
  const dir = withRecords(t, recordLines(fixed));
  const result = run(dir, 'records.jsonl', ...names);
  assert.equal(result.code, 0);
  assert.equal(result.stderr, '');
  assert.match(result.stdout, /^only different {3}candidate cand vs baseline base · 8 tasks/);
});

test('a worse verdict exits 1; --fail-on different also fails only different', (t) => {
  const worse = withRecords(
    t,
    recordLines({ tasks: 12, resolved: (task, side) => side === 'base' || task >= 9 }),
  );
  const result = run(worse, 'records.jsonl', ...names);
  assert.equal(result.code, 1);
  assert.match(result.stdout, /^worse {3}/);
  assert.equal(result.stderr, '');

  const different = withRecords(t, recordLines(fixed));
  assert.equal(run(different, 'records.jsonl', ...names).code, 0);
  const failing = run(different, 'records.jsonl', ...names, '--fail-on', 'different');
  assert.equal(failing.code, 1);
  assert.match(failing.stdout, /^only different {3}/);
});

test('invalid input exits 2 with an empty stdout and the errors on stderr', (t) => {
  const dir = withRecords(t, `${recordLines(fixed)}not json\n`);
  const result = run(dir, 'records.jsonl', ...names);
  assert.deepEqual(result, {
    code: 2,
    stdout: '',
    stderr: 'records.jsonl:17: $: not valid JSON\n',
  });
  const missing = run(dir, 'absent.jsonl', ...names);
  assert.equal(missing.code, 2);
  assert.equal(missing.stdout, '');
  assert.match(missing.stderr, /^absent\.jsonl: cannot read the file \(ENOENT\)\n/);
});

test('the json and markdown formats', (t) => {
  const dir = withRecords(t, recordLines(fixed));
  const json = run(dir, 'records.jsonl', ...names, '--format', 'json');
  assert.equal(json.code, 0);
  const parsed = JSON.parse(json.stdout);
  assert.equal(parsed.schemaVersion, 1);
  assert.equal(parsed.verdict, 'different');
  assert.equal(parsed.passed, true);
  assert.deepEqual(
    parsed.rows.map((r: { measure: string }) => r.measure),
    ['resolved', 'cost', 'time'],
  );
  const markdown = run(dir, 'records.jsonl', ...names, '--format', 'markdown');
  assert.equal(markdown.code, 0);
  assert.match(markdown.stdout, /^## agent-eval-gate: only different\n/);
  assert.match(markdown.stdout, /\n\| cost \| \$0\.575 \| \$0\.460 \| −20\.0% \|/);
});

test('the text report is laid out exactly', (t) => {
  const dir = withRecords(t, recordLines(fixed));
  assert.equal(
    run(dir, 'records.jsonl', ...names).stdout,
    `only different   candidate cand vs baseline base · 8 tasks · runs per task 1 vs 1

measure    baseline   candidate   change    95% interval     p       noise band   detectable
resolved   7/8        7/8         0.0 pts   [−37.5, +37.5]   1.000   —            ±49.5 pts
cost       $0.575     $0.460      −20.0%    [−20.0, −20.0]   0.007   —            −20.0% / +25.0%
time       95.0 s     85.5 s      −10.0%    [−10.0, −10.0]   0.010   —            −10.1% / +11.2%

resolved: no change detected, and none could have been: only 2 tasks had differing outcomes, so the smallest p any result could reach is 0.500, above alpha 0.05.
cost: moved better, −20.0% (p 0.007, 95% interval [−20.0, −20.0]).
time: moved better, −10.0% (p 0.010, 95% interval [−10.0, −10.0]).
Not better: cost and time moved better, but resolved is not shown non-inferior: the low end of its interval is −37.5 pts, below the margin of −5.0 pts.

warnings
- Uncalibrated: the baseline has too few runs per task to measure run-to-run noise (at least two on every task are needed), so no change was checked against a noise band.
`,
  );
});

test('parseCommandLine maps argv to a command', () => {
  assert.deepEqual(parseCommandLine(['-h']), { kind: 'help' });
  assert.deepEqual(parseCommandLine(['--help', '--version']), { kind: 'help' });
  assert.deepEqual(parseCommandLine(['-v']), { kind: 'version' });
  assert.equal(parseCommandLine([]).kind, 'error');
  assert.equal(parseCommandLine(['--baseline']).kind, 'error');
  assert.equal(parseCommandLine(['--bogus']).kind, 'error');
  assert.deepEqual(
    parseCommandLine(['a.jsonl', 'b.jsonl', ...names, '--reps', '1,3', '--format', 'json']),
    {
      kind: 'compare',
      options: {
        files: ['a.jsonl', 'b.jsonl'],
        baseline: 'base',
        candidate: 'cand',
        reps: [1, 3],
        format: 'json',
        allowMixedFingerprints: false,
      },
    },
  );
});
