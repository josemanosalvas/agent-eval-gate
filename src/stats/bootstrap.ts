import { prng, seedFor } from './random.ts';

/**
 * Percentile bootstrap over clusters (one item per task): draws `resamples`
 * samples of the clusters with replacement from `prng(seedFor(label, seed))`,
 * computes `stat` on each and returns the central `level` interval [lo, hi]
 * as order statistics of the sorted values. Null with fewer than two clusters.
 */
export function bootstrap<T>(
  clusters: readonly T[],
  stat: (sample: readonly T[]) => number,
  label: string,
  options: { resamples?: number; level?: number; seed?: number } = {},
): [number, number] | null {
  const { resamples = 10000, level = 0.95, seed } = options;
  const n = clusters.length;
  if (n < 2) return null;
  const rnd = prng(seedFor(label, seed));
  const vals = new Float64Array(resamples);
  const sample: T[] = clusters.slice();
  for (let b = 0; b < resamples; b++) {
    for (let i = 0; i < n; i++) sample[i] = clusters[Math.floor(rnd() * n)] as T;
    vals[b] = stat(sample);
  }
  vals.sort();
  const lo = vals[Math.floor(((1 - level) / 2) * resamples)];
  const hi = vals[Math.ceil(((1 + level) / 2) * resamples) - 1];
  if (lo === undefined || hi === undefined) throw new RangeError('too few resamples for the level');
  return [lo, hi];
}
