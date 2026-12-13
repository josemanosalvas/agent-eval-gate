/**
 * Holm's step-down procedure (Holm 1979): with the m p-values sorted
 * ascending, reject the j-th smallest (j = 0, 1, …) while p ≤ alpha / (m − j),
 * and stop at the first that is not. Returns which hypotheses are rejected, in
 * input order; controls the family-wise error rate at alpha.
 */
export function holm(pValues: readonly number[], alpha: number): boolean[] {
  if (pValues.some((p) => !(p >= 0 && p <= 1))) throw new RangeError('a p-value is not in [0, 1]');
  const m = pValues.length;
  const order = pValues.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const rejected = new Array<boolean>(m).fill(false);
  for (const [j, { p, i }] of order.entries()) {
    if (p > alpha / (m - j)) break;
    rejected[i] = true;
  }
  return rejected;
}
