/** Number of constant bets averaged: λ_g = (g / GRID) / (1 + μ0) for g = 1..GRID. */
const GRID = 100;

/** Bisection steps on (−1, 1): far below any printed precision. */
const STEPS = 60;

function check(diffs: readonly number[]): void {
  if (diffs.length === 0) throw new RangeError('no differences');
  for (const d of diffs) {
    if (!(d >= -1 && d <= 1)) throw new RangeError('a difference is outside [−1, 1]');
  }
}

/** log E(μ0), with every product summed in log space and the average taken by log-sum-exp. */
function logEvidence(diffs: readonly number[], mu0: number): number {
  const logs = new Float64Array(GRID);
  let top = -Infinity;
  for (let g = 1; g <= GRID; g++) {
    const lambda = g / GRID / (1 + mu0);
    let s = 0;
    for (const d of diffs) {
      // The factor is ≥ 0 in exact arithmetic and 0 at the largest bet when d = −1;
      // rounding can put it just below 0, where the product is 0.
      const x = lambda * (d - mu0);
      if (1 + x <= 0) {
        s = -Infinity;
        break;
      }
      s += Math.log1p(x);
    }
    logs[g - 1] = s;
    top = Math.max(top, s);
  }
  if (top === -Infinity) return -Infinity;
  let total = 0;
  for (const s of logs) total += Math.exp(s - top);
  return top + Math.log(total / GRID);
}

/**
 * Evidence against H0: the mean over tasks of E d_i is at most μ0, for
 * differences d_i ∈ [−1, 1] and μ0 ∈ (−1, 1): E(μ0) = (1/100) Σ_g Π_i
 * (1 + λ_g (d_i − μ0)) with λ_g = (g/100) / (1 + μ0), an average of constant
 * bets (Waudby-Smith & Ramdas 2024). If the d_i are independent and H0 holds,
 * each product has expectation ≤ 1 (arithmetic and geometric means), so
 * P(E(μ0) ≥ 1/a) ≤ a for every number of tasks. Infinite when the evidence
 * overflows.
 */
export function bettingEvidence(diffs: readonly number[], mu0: number): number {
  check(diffs);
  if (!(mu0 > -1 && mu0 < 1)) throw new RangeError('μ0 is outside (−1, 1)');
  return Math.exp(logEvidence(diffs, mu0));
}

/**
 * Lower confidence bound of level 1 − `a` on the mean of the expectations of
 * independent differences d_i ∈ [−1, 1]: the largest μ0 with E(μ0) ≥ 1/a
 * (see `bettingEvidence`), found by bisection, or −1 when none qualifies. It
 * exceeds the true mean with probability at most `a`, for any number of
 * tasks; the fixed grid of bets makes it independent of task order up to rounding.
 */
export function bettingLowerBound(diffs: readonly number[], a: number): number {
  check(diffs);
  if (!(a > 0 && a < 1)) throw new RangeError('the level is outside (0, 1)');
  // E falls as μ0 rises, so {μ0 : E(μ0) ≥ 1/a} is an interval starting at −1.
  const threshold = -Math.log(a);
  let lo = -1;
  let hi = 1;
  for (let i = 0; i < STEPS; i++) {
    const mid = (lo + hi) / 2;
    if (logEvidence(diffs, mid) >= threshold) lo = mid;
    else hi = mid;
  }
  return lo;
}
