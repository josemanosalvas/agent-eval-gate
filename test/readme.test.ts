import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const readme = read('README.md');

test('the README shows the output of its example command verbatim', () => {
  const command = /^node dist\/cli\.js (examples\/.*)$/m.exec(readme)?.[1];
  assert.ok(command, 'the README has no example command');
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('src/cli.ts', root)), ...command.split(' ')],
    {
      cwd: fileURLToPath(root),
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined },
    },
  );
  assert.equal(result.stderr, '');
  assert.ok(readme.includes(result.stdout), result.stdout);
});

for (const doc of ['README.md', 'docs/method.md']) {
  test(`every relative link in ${doc} points to a file that exists`, () => {
    const base = new URL(doc, root);
    const links = [...read(doc).matchAll(/\]\(([^)]+)\)|src="([^"]+)"/g)]
      .map((m) => m[1] ?? m[2] ?? '')
      .filter((link) => !/^[a-z]+:|^#/.test(link));
    for (const link of links) {
      assert.ok(existsSync(new URL(link.split('#')[0]!, base)), `${doc}: ${link}`);
    }
  });
}
