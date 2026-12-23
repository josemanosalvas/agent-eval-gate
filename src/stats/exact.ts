import { sum } from './descriptive.ts';
import { meanDifference, type TaskValues } from './tasks.ts';

/** Result of a test of the paired mean difference against within-task relabelling. */
export interface ExactBinaryTest {
  /** The observed mean difference, candidate − baseline. */
  readonly effect: number;
  /** P(T ≤ observed) under the null. */
  readonly pLower: number;
  /** P(T ≥ observed) under the null. */
  readonly pUpper: number;
  /** min(1, 2 · min(pLower, pUpper)). */
  readonly pTwoSided: number;
  /** The smallest pTwoSided any outcome with these margins could give. */
  readonly pMin: number;
  /** Standard deviation of the statistic under the null. */
  readonly nullSd: number;
  /** Tasks whose null distribution is not a single point (0 < successes < runs). */
  readonly informativeTasks: number;
}

/** A discrete distribution: ascending integer lattice keys and their probabilities. */
interface Lattice {
  readonly keys: number[];
  readonly probs: number[];
}

/** Tasks whose runs are not all alike: 0 < successes < runs. Values must be 0 or 1. */
export function informativeTasks(tasks: readonly TaskValues[]): number {
  return tasks.filter(({ baseline, candidate }) => {
    const successes = sum(baseline) + sum(candidate);
    return successes > 0 && successes < baseline.length + candidate.length;
  }).length;
}

/** Largest number of lattice points the exact null distribution may span. */
const MAX_LATTICE = 2 ** 23;

/** Thrown when the run counts make the null lattice too fine for an exact test. */
export class LatticeTooFineError extends RangeError {}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));

/**
 * Hypergeometric probabilities of the candidate's success count x for
 * x = lo..hi, given kb baseline runs, kc candidate runs and k successes in
 * all. Built by the ratio recurrence outward from the mode, so no weight
 * exceeds 1 before normalising.
 */
function hypergeometric(kb: number, kc: number, k: number): { lo: number; probs: number[] } {
  const lo = Math.max(0, k - kb);
  const hi = Math.min(kc, k);
  const mode = Math.min(hi, Math.max(lo, Math.floor(((kc + 1) * (k + 1)) / (kb + kc + 2))));
  const w = new Array<number>(hi - lo + 1).fill(0);
  w[mode - lo] = 1;
  let p = 1;
  for (let x = mode; x < hi; x++) {
    p *= ((kc - x) * (k - x)) / ((x + 1) * (kb - k + x + 1));
    w[x + 1 - lo] = p;
  }
  p = 1;
  for (let x = mode; x > lo; x--) {
    p *= (x * (kb - k + x)) / ((kc - x + 1) * (k - x + 1));
    w[x - 1 - lo] = p;
  }
  const total = sum(w);
  return { lo, probs: w.map((v) => v / total) };
}

/**
 * Distribution of the sum of two independent lattice variables whose keys are
 * multiples of `step`, accumulated in a dense array so equal keys merge exactly.
 */
function convolve(a: Lattice, b: Lattice, step: number): Lattice {
  const lo = (a.keys[0] ?? 0) + (b.keys[0] ?? 0);
  const hi = (a.keys[a.keys.length - 1] ?? 0) + (b.keys[b.keys.length - 1] ?? 0);
  const probs = new Float64Array((hi - lo) / step + 1);
  const hit = new Uint8Array(probs.length);
  a.keys.forEach((ka, i) => {
    const pa = a.probs[i] ?? 0;
    b.keys.forEach((kb, j) => {
      const at = (ka + kb - lo) / step;
      probs[at] = (probs[at] ?? 0) + pa * (b.probs[j] ?? 0);
      hit[at] = 1;
    });
  });
  const out: Lattice = { keys: [], probs: [] };
  hit.forEach((h, at) => {
    if (h === 0) return;
    out.keys.push(lo + at * step);
    out.probs.push(probs[at] ?? 0);
  });
  return out;
}

/**
 * Exact conditional test of a binary measure (values 0 or 1), stratified by
 * task: an exact test of a 2×2×K table with the mean difference as statistic
 * (exact McNemar with one run per side). Null hypothesis: within each task the candidate's runs are
 * exchangeable with the baseline's. Given each task's margins, the
 * candidate's success count is hypergeometric and the mean difference is
 * linear in it, so the exact null distribution is the convolution of the
 * per-task distributions, computed on an integer lattice.
 */
export function exactBinaryTest(tasks: readonly TaskValues[]): ExactBinaryTest {
  const effect = meanDifference(tasks);
  const n = tasks.length;
  const strata = tasks.map(({ baseline, candidate }) => {
    for (const v of [...baseline, ...candidate]) {
      if (v !== 0 && v !== 1) throw new RangeError('a binary value is neither 0 nor 1');
    }
    const kb = baseline.length;
    const kc = candidate.length;
    const x = sum(candidate);
    // The task's term of n·T is x·(kb + kc)/(kb·kc) minus a constant fixed by the margins.
    const g = gcd(kb + kc, kb * kc);
    return { kb, kc, k: sum(baseline) + x, x, num: (kb + kc) / g, den: (kb * kc) / g };
  });

  // Scale every slope to an integer weight on a common lattice.
  const scale = strata.reduce((l, s) => (l / gcd(l, s.den)) * s.den, 1);
  const groups = new Map<number, typeof strata>();
  let observed = 0;
  let span = 0;
  let step = 0;
  for (const s of strata) {
    const w = s.num * (scale / s.den);
    const group = groups.get(w);
    if (group === undefined) groups.set(w, [s]);
    else group.push(s);
    observed += s.x * w;
    span += s.kc * w;
    step = gcd(step, w);
  }
  if (!Number.isSafeInteger(scale) || span / step > MAX_LATTICE) {
    throw new LatticeTooFineError(
      'the run counts make the null lattice too fine for an exact test',
    );
  }

  // Within a group of equal weight, convolve densely over the summed success count.
  let merged: Lattice | undefined;
  for (const [w, members] of groups) {
    let lo = 0;
    let probs = [1];
    for (const s of members) {
      const h = hypergeometric(s.kb, s.kc, s.k);
      const next = new Array<number>(probs.length + h.probs.length - 1).fill(0);
      probs.forEach((p, i) => {
        h.probs.forEach((q, j) => {
          next[i + j] = (next[i + j] ?? 0) + p * q;
        });
      });
      probs = next;
      lo += h.lo;
    }
    const group = { keys: probs.map((_, i) => (lo + i) * w), probs };
    merged = merged === undefined ? group : convolve(merged, group, step);
  }
  if (merged === undefined) throw new RangeError('no tasks');
  const dist = merged;

  let pLower = 0;
  let pUpper = 0;
  dist.keys.forEach((k, i) => {
    if (k <= observed) pLower += dist.probs[i] ?? 0;
  });
  for (let i = dist.keys.length - 1; i >= 0; i--) {
    if ((dist.keys[i] ?? 0) >= observed) pUpper += dist.probs[i] ?? 0;
  }
  pLower = Math.min(1, pLower);
  pUpper = Math.min(1, pUpper);
  const first = dist.probs[0] ?? 0;
  const last = dist.probs[dist.probs.length - 1] ?? 0;

  const variance = sum(
    strata.map(({ kb, kc, k }) => {
      const N = kb + kc;
      const slope = N / (kb * kc);
      return (slope * slope * kc * k * (N - k) * (N - kc)) / (N * N * (N - 1));
    }),
  );
  return {
    effect,
    pLower,
    pUpper,
    pTwoSided: Math.min(1, 2 * Math.min(pLower, pUpper)),
    pMin: Math.min(1, 2 * Math.min(first, last)),
    nullSd: Math.sqrt(variance) / n,
    informativeTasks: informativeTasks(tasks),
  };
}
