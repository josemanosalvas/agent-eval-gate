import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

function generate(cwd: string, ...args: string[]) {
  const result = spawnSync(process.execPath, [join(cwd, 'scripts/generate-schema.ts'), ...args], {
    encoding: 'utf8',
  });
  return { code: result.status, stderr: result.stderr };
}

test('the committed JSON Schema is up to date and closed', () => {
  assert.deepEqual(generate(root, '--check'), { code: 0, stderr: '' });
  const schema = JSON.parse(readFileSync(join(root, 'schema/run.schema.json'), 'utf8'));
  assert.equal(schema.additionalProperties, false);
  assert.deepEqual(schema.required, ['setup', 'task', 'rep']);
});

test('the committed configuration JSON Schema is up to date and closed', () => {
  const schema = JSON.parse(readFileSync(join(root, 'schema/config.schema.json'), 'utf8'));
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.properties.measures.additionalProperties, false);
  assert.deepEqual(Object.keys(schema.properties.measures.properties), [
    'resolved',
    'tests_broken',
    'quality',
    'cost',
    'time',
  ]);
});

test('--check exits 1 on a stale or missing schema file, and writing fixes it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'schema-'));
  try {
    cpSync(join(root, 'scripts'), join(dir, 'scripts'), { recursive: true });
    symlinkSync(join(root, 'src'), join(dir, 'src'));
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'));
    assert.equal(generate(dir, '--check').code, 1);

    generate(dir);
    assert.deepEqual(generate(dir, '--check'), { code: 0, stderr: '' });
    assert.equal(
      readFileSync(join(dir, 'schema/run.schema.json'), 'utf8'),
      readFileSync(join(root, 'schema/run.schema.json'), 'utf8'),
    );

    assert.equal(
      readFileSync(join(dir, 'schema/config.schema.json'), 'utf8'),
      readFileSync(join(root, 'schema/config.schema.json'), 'utf8'),
    );

    mkdirSync(join(dir, 'schema'), { recursive: true });
    writeFileSync(join(dir, 'schema/run.schema.json'), '{}\n');
    writeFileSync(join(dir, 'schema/config.schema.json'), '{}\n');
    const stale = generate(dir, '--check');
    assert.equal(stale.code, 1);
    assert.match(stale.stderr, /schema\/run\.schema\.json is out of date; run npm run schema/);
    assert.match(stale.stderr, /schema\/config\.schema\.json is out of date; run npm run schema/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
