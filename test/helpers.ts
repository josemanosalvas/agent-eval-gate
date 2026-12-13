import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Comparison, Measure, Run, SetupSummary } from '../src/records/index.ts';
import { run } from './records/helpers.ts';

type Side = 'base' | 'cand';
type Generator<T> = (task: number, side: Side, rep: number) => T;

/** How to build a comparison: the number of tasks and runs per setup, and a generator per measure. */
export interface Spec {
  readonly tasks: number;
  readonly reps?: { readonly base: number; readonly cand: number };
  readonly resolved?: Generator<boolean>;
  readonly testsBroken?: Generator<number>;
  readonly quality?: Generator<number>;
  readonly cost?: Generator<number>;
  readonly time?: Generator<number>;
}

const summary = (name: string, ok: number, reps: number): SetupSummary => ({
  name,
  reps: Array.from({ length: reps }, (_, i) => i + 1),
  runs: { ok, void: 0, infraError: 0 },
  fingerprints: [],
});

/** A deterministic pseudo-random number in [0, 1) for a task, setup and repeat. */
export function noise(seed: number, task: number, side: Side, rep: number): number {
  let h =
    (seed * 73856093) ^
    (task * 19349663) ^
    ((side === 'base' ? 1 : 2) * 83492791) ^
    (rep * 2654435761);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** A comparison of setups `base` and `cand` built from `spec`; only measures with a generator are present. */
export function comparison(spec: Spec): Comparison {
  const reps = spec.reps ?? { base: 1, cand: 1 };
  const measures: Measure[] = ['resolved'];
  if (spec.testsBroken) measures.push('tests_broken');
  if (spec.quality) measures.push('quality');
  if (spec.cost) measures.push('cost');
  if (spec.time) measures.push('time');
  const runsOf = (task: number, side: Side): Run[] =>
    Array.from({ length: reps[side] }, (_, i) => {
      const rep = i + 1;
      return run({
        setup: side,
        task: `task-${String(task).padStart(3, '0')}`,
        rep,
        resolved: (spec.resolved ?? (() => true))(task, side, rep),
        testsBroken: spec.testsBroken?.(task, side, rep) ?? null,
        quality: spec.quality?.(task, side, rep) ?? null,
        costUsd: spec.cost?.(task, side, rep) ?? null,
        wallClockS: spec.time?.(task, side, rep) ?? null,
      });
    });
  return {
    baseline: summary('base', spec.tasks * reps.base, reps.base),
    candidate: summary('cand', spec.tasks * reps.cand, reps.cand),
    tasks: Array.from({ length: spec.tasks }, (_, task) => ({
      task: `task-${String(task).padStart(3, '0')}`,
      baseline: runsOf(task, 'base'),
      candidate: runsOf(task, 'cand'),
    })),
    measures,
  };
}

/** The runs of a comparison built from `spec`, one neutral run record (JSON) per line. */
export function recordLines(spec: Spec): string {
  const lines = comparison(spec).tasks.flatMap((t) =>
    [...t.baseline, ...t.candidate].map((r) =>
      JSON.stringify({
        setup: r.setup,
        task: r.task,
        rep: r.rep,
        resolved: r.resolved,
        ...(r.costUsd === null ? {} : { cost_usd: r.costUsd }),
        ...(r.wallClockS === null ? {} : { wall_clock_s: r.wallClockS }),
        ...(r.testsBroken === null ? {} : { tests_broken: r.testsBroken }),
        ...(r.quality === null ? {} : { quality: r.quality }),
      }),
    ),
  );
  return `${lines.join('\n')}\n`;
}

/** A scratch directory that is removed when the test ends. */
export function scratch(t: { after: (fn: () => void) => void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'eval-gate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Eight tasks, two of which differ on resolved, a cost and a time both lower. */
export const fixed: Spec = {
  tasks: 8,
  resolved: (t, side) => (t === 0 ? side === 'base' : t === 1 ? side === 'cand' : true),
  cost: (t, side) => (0.4 + t * 0.05) * (side === 'base' ? 1 : 0.8),
  time: (t, side) => (60 + t * 10) * (side === 'base' ? 1 : 0.9),
};
