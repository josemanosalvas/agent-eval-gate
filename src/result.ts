import type { Measure } from './records/index.ts';

/** The outcome of a comparison. */
export type Verdict = 'better' | 'worse' | 'different';

/** One setup in a result. */
export interface SetupInfo {
  readonly name: string;
  /** Fewest and most counted runs on any task. */
  readonly runsPerTask: { readonly min: number; readonly max: number };
}

/**
 * The analysis of one measure, in natural units: rates as fractions, cost in
 * USD, time in seconds. `statistic` is the difference for `resolved`,
 * `tests_broken` and `quality`, and the log ratio of totals for `cost` and
 * `time`; `noiseBand` and `detectable` are half-widths on that scale.
 */
export interface MeasureRow {
  readonly measure: Measure;
  /** Mean over tasks of the per-task mean. */
  readonly baseline: number;
  readonly candidate: number;
  readonly statistic: number;
  /** Candidate − baseline, or the relative change (ratio − 1) for `cost` and `time`. */
  readonly change: number;
  /** The `1 − alpha` interval of `change`; null with fewer than two tasks. */
  readonly interval: readonly [number, number] | null;
  /** Two-sided p-value. */
  readonly p: number;
  readonly method: 'exact' | 'permutation';
  /** Null when the baseline has a task with fewer than two counted runs. */
  readonly noiseBand: number | null;
  /** Smallest effect detectable at `alpha` with 80% power. */
  readonly detectable: number;
  /** Smallest p the outcomes could give; `resolved` with the exact test only. */
  readonly pMin: number | null;
  /** Tasks whose runs are not all alike; `resolved` only. */
  readonly informativeTasks: number | null;
  /** Which way the measure moved, or null when it did not move. */
  readonly moved: 'better' | 'worse' | null;
}

/** Everything the reports print. */
export interface Result {
  readonly verdict: Verdict;
  readonly setups: { readonly baseline: SetupInfo; readonly candidate: SetupInfo };
  readonly tasks: number;
  readonly alpha: number;
  /** False when no noise band could be measured. */
  readonly calibrated: boolean;
  readonly rows: readonly MeasureRow[];
  readonly reasons: readonly string[];
  readonly warnings: readonly string[];
}
