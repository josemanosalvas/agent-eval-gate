import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { fetchHard51 } from '../scripts/fetch-hard51.ts';

const root = new URL('../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const readme = read('README.md');

// Each example: its command, the report shown below it and the exit code stated after that.
const examples = [
  ...readme.matchAll(
    /^node dist\/cli\.js (examples\/.*)\n```\n\n```text\n([^]*?)```\n\nThe exit code is (\d)\./gm,
  ),
].map((m) => ({ command: m[1]!, report: m[2]!, code: Number(m[3]) }));

test('the README has the synthetic and the real example', () => {
  assert.deepEqual(
    examples.map(({ command }) => command.split(' ')[0]),
    ['examples/baseline.jsonl', 'examples/hard51.jsonl'],
  );
});

for (const { command, report, code } of examples) {
  test(`the README shows the report and exit code of ${command}`, async () => {
    if (command.includes('examples/hard51.jsonl')) await fetchHard51();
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
    assert.equal(result.stdout, report);
    assert.equal(result.status, code);
  });
}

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
