import { mean } from './descriptive.ts';
import { prng, seedFor, shuffleFront } from './random.ts';
import { checkTasks, finite, type TaskValues } from './tasks.ts';

/** How far apart two sets of the baseline's own runs land on a statistic. */
export interface NoiseBand {
  /** The scaled `level` quantile of |statistic| between baseline half-samples. */
  readonly band: number;
  /** Runs per half-sample, h. */
  readonly halfRuns: number;
}

/**
 * A/A noise band from the baseline's repeats. With h = ⌊min_i kb_i / 2⌋, each
 * draw takes 2h of every task's baseline values without replacement, labels
 * one half baseline and the other candidate, and computes the statistic. The
 * band is the `level` quantile of |statistic| over the draws (the order
 * statistic ⌈level · draws⌉), scaled to this comparison's run counts by
 * √((mean_i 1/kc_i + mean_i 1/kb_i) / (2/h)), the ratio of the variances of
 * a difference of means. Null (uncalibrated) unless every task has at least
 * two baseline values.
 */
export function noiseBand(
  tasks: readonly TaskValues[],
  statistic: (tasks: readonly TaskValues[]) => number,
  label: string,
  options: { draws?: number; level?: number; seed?: number } = {},
): NoiseBand | null {
  checkTasks(tasks);
  const { draws = 10000, level = 0.95, seed } = options;
  const h = Math.floor(Math.min(...tasks.map((t) => t.baseline.length)) / 2);
  if (h < 1) return null;
  const rnd = prng(seedFor(label, seed));
  // Each draw overwrites the same half-sample arrays.
  const halves = tasks.map((t) => ({
    runs: [...t.baseline],
    baseline: new Array<number>(h).fill(0),
    candidate: new Array<number>(h).fill(0),
  }));
  const vals = new Float64Array(draws);
  for (let d = 0; d < draws; d++) {
    for (const { runs, baseline, candidate } of halves) {
      shuffleFront(runs, 2 * h, rnd);
      for (let j = 0; j < h; j++) {
        baseline[j] = runs[j] ?? 0;
        candidate[j] = runs[h + j] ?? 0;
      }
    }
    vals[d] = Math.abs(finite(statistic(halves), 'the statistic of a half-sample'));
  }
  vals.sort();
  const raw = vals[Math.ceil(level * draws) - 1];
  if (raw === undefined) throw new RangeError('too few draws for the level');
  const scale = Math.sqrt(
    (mean(tasks.map((t) => 1 / t.candidate.length)) +
      mean(tasks.map((t) => 1 / t.baseline.length))) /
      (2 / h),
  );
  return { band: raw * scale, halfRuns: h };
}
