import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { USAGE } from '../src/args.ts';
import { run } from '../src/run.ts';
import { recordLines, scratch, type Spec } from './helpers.ts';

// Plain verdict words: styleText colours only on a terminal, and tests never run on one.
delete process.env['FORCE_COLOR'];
process.env['NO_COLOR'] = '1';

const better: Partial<Spec> = { resolved: (t, side) => side === 'cand' || t >= 9 };
const worse: Partial<Spec> = { resolved: (t, side) => side === 'base' || t >= 9 };
const same: Partial<Spec> = {};
function setup(t: { after: (fn: () => void) => void }, spec: Partial<Spec>) {
  const dir = scratch(t);
  const records = join(dir, 'records.jsonl');
  writeFileSync(records, recordLines({ tasks: 12, ...spec }));
  return { dir, records };
}

function cli(dir: string, args: readonly string[]) {
  let out = '';
  let err = '';
  const code = run(
    args,
    dir,
    (text) => (out += text),
    (text) => (err += text),
  );
  return { code, out, err };
}

const names = ['--baseline', 'base', '--candidate', 'cand'];

test('a better verdict passes with exit 0 and only the report on stdout', (t) => {
  const { dir, records } = setup(t, better);
  const result = cli(dir, [records, ...names]);
  assert.equal(result.code, 0);
  assert.equal(result.err, '');
  assert.match(
    result.out,
    /^better {3}candidate cand vs baseline base · 12 tasks · runs per task 1 vs 1\n/,
  );
});

test('a worse verdict fails with exit 1', (t) => {
  const { dir, records } = setup(t, worse);
  const result = cli(dir, [records, ...names]);
  assert.equal(result.code, 1);
  assert.match(result.out, /^worse {3}/);
  assert.equal(result.err, '');
});

test('only different passes, and fails with --fail-on different', (t) => {
  const { dir, records } = setup(t, same);
  assert.equal(cli(dir, [records, ...names]).code, 0);
  const failing = cli(dir, [records, ...names, '--fail-on', 'different']);
  assert.equal(failing.code, 1);
  assert.match(failing.out, /^only different {3}/);
});

test('input errors exit 2 with an empty stdout and every error on stderr, without usage', (t) => {
  const { dir, records } = setup(t, same);
  const bad = join(dir, 'bad.jsonl');
  writeFileSync(bad, '{"setup": 1}\nnot json\n');
  const result = cli(dir, [records, bad, '--baseline', 'base', '--candidate', 'nope']);
  assert.equal(result.code, 2);
  assert.equal(result.out, '');
  const lines = result.err.trimEnd().split('\n');
  assert.ok(lines.length >= 2);
  assert.ok(lines.some((l) => l.startsWith(`${bad}:1: `)));
  assert.ok(lines.some((l) => l === `${bad}:2: $: not valid JSON`));
  // Errors in reading are reported alone: the records read are incomplete.
  assert.ok(!lines.some((l) => l.includes('is not in the records')));
  assert.ok(lines.every((l) => l.startsWith(`${bad}:`)));
  assert.ok(!result.err.includes('Usage:'));
});

test('an unexpected error exits 2 with one internal-error line on stderr and nothing on stdout', (t) => {
  const { dir, records } = setup(t, same);
  let out = '';
  let err = '';
  const code = run(
    [records, ...names],
    dir,
    () => {
      throw new TypeError('boom');
    },
    (text) => (err += text),
  );
  assert.equal(code, 2);
  assert.equal(out, '');
  assert.equal(err, 'agent-eval-gate: internal error: boom\n');
});

test('selective reruns are an input error that names the repeats to use', (t) => {
  const { dir, records } = setup(t, { resolved: (task) => task > 0 });
  writeFileSync(
    records,
    `${recordLines({ tasks: 12, resolved: (task) => task > 0 })}${JSON.stringify({ setup: 'cand', task: 'task-000', rep: 2, resolved: true })}\n`,
  );
  const result = cli(dir, [records, ...names]);
  assert.equal(result.code, 2);
  assert.equal(result.out, '');
  assert.match(result.err, /selective|extra repeats/);
  assert.equal(cli(dir, [records, ...names, '--reps', '1']).code, 0);
});

test('usage errors list every problem and the usage text, with an empty stdout', (t) => {
  const dir = scratch(t);
  const result = cli(dir, ['--format', 'yaml', '--reps', '1,x', '--fail-on', 'never']);
  assert.equal(result.code, 2);
  assert.equal(result.out, '');
  assert.equal(
    result.err,
    `agent-eval-gate: missing records file
agent-eval-gate: missing --baseline
agent-eval-gate: missing --candidate
agent-eval-gate: --format must be text, json or markdown, not "yaml"
agent-eval-gate: --fail-on must be worse or different, not "never"
agent-eval-gate: --reps must be positive integers separated by commas, such as 1,2,3, not "1,x"

${USAGE}`,
  );
  assert.equal(cli(dir, ['--bogus']).code, 2);
  for (const reps of ['0', '1,,2', '-1', '1.5', '']) {
    assert.equal(cli(dir, ['r.jsonl', ...names, '--reps', reps]).code, 2, `--reps ${reps}`);
  }
});

test('--help and --version print to stdout with exit 0', (t) => {
  const dir = scratch(t);
  assert.deepEqual(cli(dir, ['--help']), { code: 0, out: USAGE, err: '' });
  assert.match(cli(dir, ['-v']).out, /^\d+\.\d+\.\d+\n$/);
});

test('--reps picks repeats', (t) => {
  const { dir, records } = setup(t, {
    reps: { base: 2, cand: 2 },
    quality: (task, side, rep) => task + (side === 'base' ? 0 : 0.01 * rep),
  });
  assert.match(cli(dir, [records, ...names]).out, /runs per task 2 vs 2/);
  assert.match(cli(dir, [records, ...names, '--reps', '2']).out, /runs per task 1 vs 1/);
  assert.match(cli(dir, [records, ...names, '--reps', '1,2']).out, /runs per task 2 vs 2/);
});

test('the formats: text, markdown and json', (t) => {
  const { dir, records } = setup(t, better);
  const markdown = cli(dir, [records, ...names, '--format', 'markdown']);
  assert.equal(markdown.code, 0);
  assert.match(
    markdown.out,
    /^## agent-eval-gate: better\n\ncandidate `cand` vs baseline `base` · 12 tasks/,
  );
  assert.match(
    markdown.out,
    /\n\| measure \| baseline \| candidate \| change \| bootstrap 95% \| p \| noise band \| detectable \|\n\| --- /,
  );
  const json = cli(dir, [records, ...names, '--format', 'json']);
  assert.equal(json.code, 0);
  assert.ok(json.out.endsWith('}\n'));
  const parsed = JSON.parse(json.out);
  assert.deepEqual(Object.keys(parsed), [
    'schemaVersion',
    'verdict',
    'passed',
    'setups',
    'tasks',
    'alpha',
    'calibrated',
    'rows',
    'reasons',
    'warnings',
  ]);
  assert.equal(parsed.schemaVersion, 1);
  assert.equal(parsed.verdict, 'better');
  assert.equal(parsed.passed, true);
  assert.deepEqual(Object.keys(parsed.rows[0]), [
    'measure',
    'baseline',
    'candidate',
    'statistic',
    'change',
    'interval',
    'p',
    'method',
    'noiseBand',
    'detectable',
    'pMin',
    'informativeTasks',
    'margin',
    'tolerance',
    'nonInferiority',
    'moved',
  ]);
  assert.equal(parsed.rows[0].baseline, 0.25, 'unrounded natural units');
});

test('the json report says whether the gate passed under --fail-on', (t) => {
  const { dir, records } = setup(t, same);
  assert.equal(JSON.parse(cli(dir, [records, ...names, '--format', 'json']).out).passed, true);
  const failing = cli(dir, [records, ...names, '--format', 'json', '--fail-on', 'different']);
  assert.equal(failing.code, 1);
  assert.equal(JSON.parse(failing.out).passed, false);
});

test('the configuration is read from the working directory, and --config names another', (t) => {
  const { dir, records } = setup(t, same);
  writeFileSync(join(dir, 'agent-eval-gate.json'), JSON.stringify({ failOn: 'different' }));
  assert.equal(cli(dir, [records, ...names]).code, 1);
  mkdirSync(join(dir, 'ci'));
  writeFileSync(join(dir, 'ci', 'lenient.json'), JSON.stringify({ failOn: 'worse' }));
  assert.equal(cli(dir, [records, ...names, '--config', 'ci/lenient.json']).code, 0);
});

test('command-line flags override the configuration file', (t) => {
  const { dir, records } = setup(t, same);
  writeFileSync(join(dir, 'agent-eval-gate.json'), JSON.stringify({ failOn: 'different' }));
  assert.equal(cli(dir, [records, ...names, '--fail-on', 'worse']).code, 0);
  assert.equal(
    JSON.parse(cli(dir, [records, ...names, '--fail-on', 'worse', '--format', 'json']).out).passed,
    true,
  );
});

/** Records whose two setups each carry two fingerprints, alternating by task. */
function mixedRecords(t: { after: (fn: () => void) => void }) {
  const dir = scratch(t);
  const records = join(dir, 'records.jsonl');
  const lines = recordLines({ tasks: 12 }).trimEnd().split('\n');
  const tagged = lines.map((line, i) =>
    line.replace(/}$/, `,"fingerprint":{"model":"m${Math.floor(i / 2) % 2}"}}`),
  );
  writeFileSync(records, `${tagged.join('\n')}\n`);
  return { dir, records };
}

test('mixed fingerprints are refused, and with the flag they are warnings in every format', (t) => {
  const { dir, records } = mixedRecords(t);
  const refused = cli(dir, [records, ...names]);
  assert.equal(refused.code, 2);
  assert.match(
    refused.err,
    /counted runs carry 2 different fingerprints.*pass --allow-mixed-fingerprints/,
  );
  for (const format of ['text', 'markdown', 'json']) {
    const result = cli(dir, [records, ...names, '--allow-mixed-fingerprints', '--format', format]);
    assert.equal(result.code, 0, format);
    assert.match(result.out, /counted runs carry 2 different fingerprints/, format);
  }
});

test('the configuration file can allow mixed fingerprints too', (t) => {
  const { dir, records } = mixedRecords(t);
  writeFileSync(
    join(dir, 'agent-eval-gate.json'),
    JSON.stringify({ allowMixedFingerprints: true }),
  );
  assert.equal(cli(dir, [records, ...names]).code, 0);
});

test('configuration changes the analysis: a tolerance makes a cost rise worse, off drops a measure', (t) => {
  const { dir, records } = setup(t, {
    cost: (task, side) => (1 + task * 0.1) * (side === 'base' ? 1 : 1.4),
    time: (task) => 60 + task,
  });
  assert.equal(cli(dir, [records, ...names]).code, 0);
  writeFileSync(
    join(dir, 'agent-eval-gate.json'),
    JSON.stringify({ measures: { cost: { tolerance: 0.1 }, time: 'off' } }),
  );
  const result = cli(dir, [records, ...names]);
  assert.equal(result.code, 1);
  assert.doesNotMatch(result.out, /^time /m);
});

test('an invalid configuration exits 2 with file: path: message lines', (t) => {
  const { dir, records } = setup(t, same);
  writeFileSync(
    join(dir, 'agent-eval-gate.json'),
    JSON.stringify({ alpha: 2, measures: { resolved: 'off' } }),
  );
  const result = cli(dir, [records, ...names]);
  assert.equal(result.code, 2);
  assert.equal(result.out, '');
  assert.deepEqual(result.err.trimEnd().split('\n'), [
    'agent-eval-gate.json: alpha: must be between 0.001 and 0.2 (got 2)',
    'agent-eval-gate.json: measures.resolved: must be an object; resolved cannot be off (got "off")',
  ]);
  const missing = cli(dir, [records, ...names, '--config', 'nope.json']);
  assert.equal(missing.code, 2);
  assert.match(missing.err, /^nope\.json: cannot read the file \(ENOENT\)/);
});

test('config errors and input errors are reported together', (t) => {
  const { dir, records } = setup(t, same);
  writeFileSync(join(dir, 'agent-eval-gate.json'), '{');
  const result = cli(dir, [records, '--baseline', 'base', '--candidate', 'nope']);
  assert.equal(result.code, 2);
  assert.equal(result.err.trimEnd().split('\n').length, 2);
});
