import { mean } from './descriptive.ts';

/** Values of one measure for one task: one number per valid run, per setup. */
export interface TaskValues {
  readonly baseline: readonly number[];
  readonly candidate: readonly number[];
}

/** Throws a RangeError unless there is at least one task and every side has a value. */
export function checkTasks(tasks: readonly TaskValues[]): void {
  if (tasks.length === 0) throw new RangeError('no tasks');
  for (const t of tasks) {
    if (t.baseline.length === 0 || t.candidate.length === 0) {
      throw new RangeError('a task has no values on one side');
    }
  }
}

/** Throws a RangeError unless `x` is finite; returns it. */
export function finite(x: number, what: string): number {
  if (!Number.isFinite(x)) throw new RangeError(`${what} is not finite`);
  return x;
}

/**
 * Mean over tasks of (mean of the candidate's values − mean of the baseline's
 * values): the paired difference with repeats averaged within each task.
 */
export function meanDifference(tasks: readonly TaskValues[]): number {
  checkTasks(tasks);
  let total = 0;
  for (const t of tasks) total += mean(t.candidate) - mean(t.baseline);
  return finite(total / tasks.length, 'the mean difference');
}

/**
 * log(Σ_tasks mean(candidate) / Σ_tasks mean(baseline)): the log ratio of
 * totals, with repeats averaged within each task. The relative change is
 * exp(x) − 1. Throws a RangeError unless both totals are positive.
 */
export function logRatioOfTotals(tasks: readonly TaskValues[]): number {
  checkTasks(tasks);
  let b = 0;
  let c = 0;
  for (const t of tasks) {
    b += mean(t.baseline);
    c += mean(t.candidate);
  }
  if (!(b > 0 && c > 0)) throw new RangeError('a total is not positive');
  return finite(Math.log(c / b), 'the log ratio of totals');
}
