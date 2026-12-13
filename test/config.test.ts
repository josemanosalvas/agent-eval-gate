import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { DEFAULTS, loadConfig } from '../src/config.ts';
import { scratch } from './helpers.ts';

const file = (dir: string, name: string, content: unknown) =>
  writeFileSync(join(dir, name), typeof content === 'string' ? content : JSON.stringify(content));

test('without a file the configuration is empty and the defaults apply', (t) => {
  assert.deepEqual(loadConfig(scratch(t)), { config: {}, errors: [] });
  assert.deepEqual(DEFAULTS, {
    alpha: 0.05,
    failOn: 'worse',
    allowMixedFingerprints: false,
    margins: { resolved: 0.05, tests_broken: 0, quality: 0 },
  });
});

test('agent-eval-gate.json in the working directory is found', (t) => {
  const dir = scratch(t);
  const config = {
    $schema: 'schema/config.schema.json',
    alpha: 0.1,
    failOn: 'different',
    allowMixedFingerprints: true,
    measures: { resolved: { margin: 0.1 }, quality: 'off', cost: { tolerance: 0.1 }, time: {} },
  };
  file(dir, 'agent-eval-gate.json', config);
  assert.deepEqual(loadConfig(dir), { config, errors: [] });
});

test('--config names another file, relative to the working directory', (t) => {
  const dir = scratch(t);
  mkdirSync(join(dir, 'ci'));
  file(dir, 'agent-eval-gate.json', { alpha: 0.1 });
  file(join(dir, 'ci'), 'strict.json', { alpha: 0.01 });
  assert.deepEqual(loadConfig(dir, 'ci/strict.json'), { config: { alpha: 0.01 }, errors: [] });
});

test('a named file that cannot be read is an error; a discovered one that is a directory too', (t) => {
  const dir = scratch(t);
  assert.deepEqual(loadConfig(dir, 'missing.json').errors, [
    'missing.json: cannot read the file (ENOENT)',
  ]);
  mkdirSync(join(dir, 'agent-eval-gate.json'));
  assert.deepEqual(loadConfig(dir).errors, ['agent-eval-gate.json: cannot read the file (EISDIR)']);
});

const invalid: readonly [string, unknown, string][] = [
  ['not JSON', '{', 'c.json: $: not valid JSON'],
  ['not an object', '[]', 'c.json: $: Invalid input: expected object, received array'],
  ['an unknown key', { alhpa: 0.1 }, 'c.json: alhpa: unknown field'],
  ['alpha of 0', { alpha: 0 }, 'c.json: alpha: Too small: expected number to be >0 (got 0)'],
  ['alpha of 1', { alpha: 1 }, 'c.json: alpha: Too big: expected number to be <1 (got 1)'],
  [
    'alpha as text',
    { alpha: '0.05' },
    'c.json: alpha: Invalid input: expected number, received string (got "0.05")',
  ],
  [
    'a bad failOn',
    { failOn: 'better' },
    'c.json: failOn: Invalid option: expected one of "worse"|"different" (got "better")',
  ],
  [
    'mixed fingerprints as text',
    { allowMixedFingerprints: 'yes' },
    'c.json: allowMixedFingerprints: Invalid input: expected boolean, received string (got "yes")',
  ],
  ['an unknown measure', { measures: { speed: 'off' } }, 'c.json: measures.speed: unknown field'],
  [
    'resolved off',
    { measures: { resolved: 'off' } },
    'c.json: measures.resolved: must be an object; resolved cannot be off (got "off")',
  ],
  [
    'a tolerance on resolved',
    { measures: { resolved: { tolerance: 0.1 } } },
    'c.json: measures.resolved.tolerance: unknown field',
  ],
  [
    'a margin on cost',
    { measures: { cost: { margin: 0.1 } } },
    'c.json: measures.cost.margin: unknown field',
  ],
  [
    'a negative margin',
    { measures: { quality: { margin: -1 } } },
    'c.json: measures.quality.margin: Too small: expected number to be >=0 (got -1)',
  ],
  [
    'a negative tolerance',
    { measures: { time: { tolerance: -0.1 } } },
    'c.json: measures.time.tolerance: Too small: expected number to be >=0 (got -0.1)',
  ],
  [
    'a measure that is neither off nor an object',
    { measures: { cost: 'on' } },
    'c.json: measures.cost: must be "off" or an object (got "on")',
  ],
];

for (const [name, content, expected] of invalid) {
  test(`invalid configuration: ${name}`, (t) => {
    const dir = scratch(t);
    file(dir, 'c.json', content);
    assert.deepEqual(loadConfig(dir, 'c.json'), { config: {}, errors: [expected] });
  });
}

test('every problem of a file is listed', (t) => {
  const dir = scratch(t);
  file(dir, 'c.json', { alpha: 2, failOn: 'no', extra: true });
  assert.equal(loadConfig(dir, 'c.json').errors.length, 3);
});
