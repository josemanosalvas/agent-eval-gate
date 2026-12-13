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

measure    baseline   candidate   change    bootstrap 95%    p       noise band   detectable
resolved   7/8        7/8         0.0 pts   [−37.5, +37.5]   1.000   —            —
cost       $0.575     $0.460      −20.0%    [−20.0, −20.0]   0.007   —            −20.0% / +25.0%
time       95.0 s     85.5 s      −10.0%    [−10.0, −10.0]   0.010   —            −10.1% / +11.2%

resolved: no change detected, and none could have been: only 2 tasks had differing outcomes, so the smallest p any result could reach is 0.500, above alpha 0.05.
cost: moved better, −20.0% (p 0.007, bootstrap 95% interval [−20.0, −20.0]).
time: moved better, −10.0% (p 0.010, bootstrap 95% interval [−10.0, −10.0]).
Not better: cost and time moved better, but resolved is not shown non-inferior: a drop of up to 59.6 pts cannot be excluded (margin 5.0 pts).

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

test('a single-valued flag given twice is a usage error', (t) => {
  const dir = withRecords(t, recordLines(fixed));
  const result = run(
    dir,
    'records.jsonl',
    '--baseline',
    'cand',
    '--baseline',
    'base',
    '--candidate',
    'cand',
  );
  assert.equal(result.code, 2);
  assert.equal(result.stdout, '');
  assert.match(
    result.stderr,
    /^agent-eval-gate: --baseline was given more than once \(cand, base\); give it once\n/,
  );
  assert.ok(result.stderr.endsWith(USAGE));
  const command = parseCommandLine(['r.jsonl', ...names, '--format=json', '--format', 'text']);
  assert.equal(command.kind, 'error');
  assert.deepEqual(
    parseCommandLine([
      'r.jsonl',
      ...names,
      '--allow-mixed-fingerprints',
      '--allow-mixed-fingerprints',
    ]).kind,
    'compare',
  );
});

test('the same records file given twice is a usage error that names it', (t) => {
  const dir = withRecords(t, recordLines(fixed));
  const result = run(dir, 'records.jsonl', './records.jsonl', ...names);
  assert.equal(result.code, 2);
  assert.equal(result.stdout, '');
  assert.match(
    result.stderr,
    /^agent-eval-gate: the records file ".\/records\.jsonl" was given more than once\n/,
  );
  assert.ok(!result.stderr.includes('several runs'));
  const other = join(dir, 'other.jsonl');
  writeFileSync(other, recordLines(fixed));
  assert.equal(run(dir, 'records.jsonl', 'other.jsonl', ...names).code, 2);
});

test('errors in reading are reported alone, without selection noise', (t) => {
  const dir = withRecords(t, recordLines(fixed));
  const missing = run(dir, 'nowhere.jsonl', ...names);
  assert.deepEqual(missing, {
    code: 2,
    stdout: '',
    stderr: 'nowhere.jsonl: cannot read the file (ENOENT)\n',
  });
  writeFileSync(join(dir, 'bad.jsonl'), 'not json\n');
  const bad = run(dir, 'bad.jsonl', ...names);
  assert.equal(bad.code, 2);
  assert.equal(bad.stderr, 'bad.jsonl:1: $: not valid JSON\n');
  const half = run(dir, 'records.jsonl', 'bad.jsonl', ...names);
  assert.equal(half.stderr, 'bad.jsonl:1: $: not valid JSON\n');
});

test('cost that is zero on some run is an input error unless the configuration switches it off', (t) => {
  const lines = recordLines(fixed).trimEnd().split('\n');
  lines[0] = JSON.stringify({ ...JSON.parse(lines[0]!), cost_usd: 0 });
  const dir = withRecords(t, `${lines.join('\n')}\n`);
  const refused = run(dir, 'records.jsonl', ...names);
  assert.equal(refused.code, 2);
  assert.equal(refused.stdout, '');
  assert.match(refused.stderr, /^cost_usd is not above 0 on 1 counted run: records\.jsonl:1\./);
  assert.match(
    refused.stderr,
    /switch cost off in the configuration \("measures": \{"cost": "off"\}\)\n$/,
  );
  writeFileSync(join(dir, 'agent-eval-gate.json'), '{"measures":{"cost":"off"}}');
  const off = run(dir, 'records.jsonl', ...names);
  assert.equal(off.code, 0);
  assert.match(off.stdout, /\nresolved /);
  assert.match(off.stdout, /\ntime /);
  assert.ok(!off.stdout.includes('\ncost '));
  // A free or local model: every cost is 0.
  const free = recordLines(fixed)
    .trimEnd()
    .split('\n')
    .map((l) => JSON.stringify({ ...JSON.parse(l), cost_usd: 0 }))
    .join('\n');
  writeFileSync(join(dir, 'records.jsonl'), `${free}\n`);
  assert.equal(run(dir, 'records.jsonl', ...names).code, 0);
});

test('names such as __proto__ and constructor are plain data end to end', (t) => {
  const record = (setup: string, task: string, fingerprint?: object) =>
    JSON.stringify({
      setup,
      task,
      rep: 1,
      resolved: true,
      ...(fingerprint ? { fingerprint } : {}),
    });
  const lines = [
    '{"setup":"base","task":"__proto__","rep":1,"resolved":true,"fingerprint":{"__proto__":"y"}}',
    record('base', 'constructor', {}),
    record('cand', '__proto__'),
    record('cand', 'constructor'),
  ];
  const dir = withRecords(t, `${lines.join('\n')}\n`);
  const mixed = run(dir, 'records.jsonl', ...names);
  assert.equal(mixed.code, 2);
  assert.match(
    mixed.stderr,
    /setup "base": counted runs carry 2 different fingerprints\. __proto__: y \(1 run\), \(absent\) \(1 run\)\./,
  );
  const allowed = run(dir, 'records.jsonl', ...names, '--allow-mixed-fingerprints');
  assert.equal(allowed.code, 0);
  assert.match(allowed.stdout, /· 2 tasks ·/);
  assert.match(allowed.stdout, /__proto__: y \(1 run\), \(absent\) \(1 run\)/);
  const odd = [record('constructor', '__proto__'), record('__proto__', '__proto__')];
  writeFileSync(join(dir, 'odd.jsonl'), `${odd.join('\n')}\n`);
  const names2 = ['--baseline', 'constructor', '--candidate', '__proto__'];
  assert.equal(run(dir, 'odd.jsonl', ...names2).code, 0);
});
