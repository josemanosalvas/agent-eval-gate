/** Base seed of every seeded draw unless a caller gives another. */
const BASE_SEED = 20261208;

/** 32-bit FNV-1a hash of a string's UTF-16 code units. */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** mulberry32: a small seeded PRNG returning floats in [0, 1). */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The seed of one labelled quantity: the base seed XOR the FNV-1a hash of the
 * label, so adding a quantity does not change the draws of another.
 */
export function seedFor(label: string, baseSeed: number = BASE_SEED): number {
  return (baseSeed ^ fnv1a(label)) >>> 0;
}

/** Moves a uniformly random subset of `m` of the values to the front (partial Fisher–Yates). */
export function shuffleFront(xs: number[], m: number, rnd: () => number): void {
  for (let j = 0; j < m; j++) {
    const r = j + Math.floor(rnd() * (xs.length - j));
    const v = xs[r] as number;
    xs[r] = xs[j] as number;
    xs[j] = v;
  }
}
