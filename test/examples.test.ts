import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const example = (name: string) =>
  fileURLToPath(new URL(`../examples/${name}.jsonl`, import.meta.url));

function gate(candidate: string, ...args: string[]) {
  const result = spawnSync(
    process.execPath,
    [
      cli,
      example('baseline'),
      example(candidate),
      '--baseline',
      'baseline',
      '--candidate',
      candidate,
      ...args,
    ],
    { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined } },
  );
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

const expected = [
  { candidate: 'same', verdict: 'only different', code: 0 },
  { candidate: 'better', verdict: 'better', code: 0 },
  { candidate: 'worse', verdict: 'worse', code: 1 },
];

for (const { candidate, verdict, code } of expected) {
  test(`the ${candidate} example is ${verdict} and exits ${code}`, () => {
    const result = gate(candidate);
    assert.equal(result.code, code);
    assert.ok(result.stdout.split('\n')[0]?.startsWith(`${verdict}   `), result.stdout);
    assert.doesNotMatch(result.stdout, /Uncalibrated/);
    assert.equal(result.stderr, '');
  });
}

test('--fail-on different fails the A/A pair', () => {
  const result = gate('same', '--fail-on', 'different');
  assert.equal(result.code, 1);
  assert.equal(result.stderr, '');
});

test('the JSON report of the worse example says worse, failed and resolved moved worse', () => {
  const result = gate('worse', '--format', 'json');
  assert.equal(result.code, 1);
  const report = JSON.parse(result.stdout);
  assert.equal(report.verdict, 'worse');
  assert.equal(report.passed, false);
  assert.equal(report.calibrated, true);
  const resolved = report.rows.find((row: { measure: string }) => row.measure === 'resolved');
  assert.equal(resolved.moved, 'worse');
});
