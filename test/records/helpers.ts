import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readRuns } from '../../src/records/index.ts';
import type { Run } from '../../src/records/index.ts';

/** Writes `lines` (strings, or objects as JSON) to a temporary file and reads them as runs. */
export function readLines(lines: readonly unknown[]) {
  const dir = mkdtempSync(join(tmpdir(), 'records-'));
  try {
    const file = join(dir, 'runs.jsonl');
    writeFileSync(
      file,
      lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n',
    );
    return { file, ...readRuns([file]) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

let nextLine = 1;

/** A counted run with measures; any field can be overridden. */
export function run(overrides: Partial<Run> = {}): Run {
  return {
    setup: 'base',
    task: 'example__repo-1',
    rep: 1,
    status: 'ok',
    resolved: true,
    costUsd: 0.5,
    wallClockS: 100,
    testsBroken: null,
    quality: null,
    fingerprint: {},
    source: { file: 'runs.jsonl', line: nextLine++ },
    ...overrides,
  };
}

/** One run per task for each setup, resolved unless listed in `failing`. */
export function pairedRuns(
  tasks: readonly string[],
  options: { failing?: readonly string[]; reps?: readonly number[] } = {},
): Run[] {
  return ['base', 'cand'].flatMap((setup) =>
    tasks.flatMap((task) =>
      (options.reps ?? [1]).map((rep) =>
        run({ setup, task, rep, resolved: !options.failing?.includes(task) }),
      ),
    ),
  );
}

/** The runs with ordinary fingerprint objects, which deepEqual can compare with object literals. */
export const plain = (runs: readonly Run[]) =>
  runs.map((r) => ({ ...r, fingerprint: { ...r.fingerprint } }));
