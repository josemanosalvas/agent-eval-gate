/** Sum of the values (0 for none). */
export function sum(xs: readonly number[]): number {
  return xs.reduce((a, b) => a + b, 0);
}

/** Arithmetic mean; throws a RangeError for no values. */
export function mean(xs: readonly number[]): number {
  if (xs.length === 0) throw new RangeError('mean of no values');
  return sum(xs) / xs.length;
}

/** Round half away from zero to `dp` decimals. For output only, never inside a statistic. */
export function round(x: number, dp = 4): number {
  const f = 10 ** dp;
  const v = (Math.sign(x) * Math.round(Math.abs(x) * f + 1e-9)) / f;
  return Object.is(v, -0) ? 0 : v;
}
