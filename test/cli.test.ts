import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { USAGE, parseCommandLine } from '../src/args.ts';

const cli = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

function run(...args: string[]) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

test('--version prints the package version', () => {
  assert.deepEqual(run('--version'), { code: 0, stdout: `${manifest.version}\n`, stderr: '' });
  assert.deepEqual(run('-v'), { code: 0, stdout: `${manifest.version}\n`, stderr: '' });
});

test('--help prints usage with the exit-code contract on stdout', () => {
  const result = run('--help');
  assert.deepEqual(result, { code: 0, stdout: USAGE, stderr: '' });
  assert.match(result.stdout, /^Usage: agent-eval-gate <records\.jsonl\.\.\.>/);
  assert.match(result.stdout, /2 {2}invalid usage, input or configuration/);
});

test('no arguments exits 2 with usage on stderr only', () => {
  assert.deepEqual(run(), {
    code: 2,
    stdout: '',
    stderr: `agent-eval-gate: missing records file\n\n${USAGE}`,
  });
});

test('an unknown flag exits 2 with usage on stderr only', () => {
  const result = run('--bogus');
  assert.equal(result.code, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /^agent-eval-gate: Unknown option '--bogus'/);
  assert.ok(result.stderr.endsWith(USAGE));
});

test('a complete command line is rejected until comparing is implemented', () => {
  const result = run('records.jsonl', '--baseline', 'a', '--candidate', 'b');
  assert.equal(result.code, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /not implemented yet/);
});

test('parseCommandLine maps argv to a command', () => {
  assert.deepEqual(parseCommandLine(['-h']), { kind: 'help' });
  assert.deepEqual(parseCommandLine(['--help', '--version']), { kind: 'help' });
  assert.deepEqual(parseCommandLine(['-v']), { kind: 'version' });
  assert.equal(parseCommandLine([]).kind, 'error');
  assert.equal(parseCommandLine(['--baseline']).kind, 'error');
  assert.equal(parseCommandLine(['--bogus']).kind, 'error');
});
