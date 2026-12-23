import { prng, seedFor, shuffleFront } from './random.ts';
import { checkTasks, finite, type TaskValues } from './tasks.ts';

/** Result of a Monte Carlo relabelling test. */
export interface PermutationTest {
  /** The observed statistic. */
  readonly effect: number;
  /** (1 + #{draws ≤ observed}) / (permutations + 1). */
  readonly pLower: number;
  /** (1 + #{draws ≥ observed}) / (permutations + 1). */
  readonly pUpper: number;
  /** min(1, 2 · min(pLower, pUpper)). */
  readonly pTwoSided: number;
  /** Standard deviation of the statistic over the draws. */
  readonly nullSd: number;
}

/**
 * Monte Carlo relabelling test of any statistic. Null hypothesis: within each
 * task the candidate's runs are exchangeable with the baseline's. Each draw
 * relabels the runs within every task at random, keeping each side's run
 * count, and recomputes the statistic; p-values count the observed labelling
 * as one draw (Phipson & Smyth 2010), so they are never 0. Draws within a
 * relative 1e-9 of the observed value, scaled by the largest magnitude seen,
 * count as equal to it.
 */
export function permutationTest(
  tasks: readonly TaskValues[],
  statistic: (tasks: readonly TaskValues[]) => number,
  label: string,
  options: { permutations?: number; seed?: number } = {},
): PermutationTest {
  checkTasks(tasks);
  const { permutations = 10000, seed } = options;
  const effect = finite(statistic(tasks), 'the statistic');
  const rnd = prng(seedFor(label, seed));
  // Relabel in place: each draw overwrites the same arrays.
  const relabelled = tasks.map((t) => ({
    runs: [...t.baseline, ...t.candidate],
    baseline: [...t.baseline],
    candidate: [...t.candidate],
  }));
  const draws = new Float64Array(permutations);
  for (let d = 0; d < permutations; d++) {
    for (const { runs, baseline, candidate } of relabelled) {
      shuffleFront(runs, baseline.length, rnd);
      runs.forEach((v, j) => {
        if (j < baseline.length) baseline[j] = v;
        else candidate[j - baseline.length] = v;
      });
    }
    draws[d] = finite(statistic(relabelled), 'the statistic of a relabelling');
  }

  let largest = Math.abs(effect);
  let total = 0;
  for (const x of draws) {
    largest = Math.max(largest, Math.abs(x));
    total += x;
  }
  const tolerance = 1e-9 * largest;
  const centre = total / permutations;
  let below = 0;
  let above = 0;
  let squares = 0;
  for (const x of draws) {
    if (x <= effect + tolerance) below++;
    if (x >= effect - tolerance) above++;
    squares += (x - centre) ** 2;
  }
  const pLower = (1 + below) / (permutations + 1);
  const pUpper = (1 + above) / (permutations + 1);
  return {
    effect,
    pLower,
    pUpper,
    pTwoSided: Math.min(1, 2 * Math.min(pLower, pUpper)),
    nullSd: Math.sqrt(squares / permutations),
  };
}
