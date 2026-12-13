/**
 * A record with no prototype, so that any key, `__proto__` and `constructor`
 * included, is plain data: it is never inherited and never dropped.
 */
export function plainRecord<T>(entries: Iterable<readonly [string, T]>): Record<string, T> {
  const record: Record<string, T> = Object.create(null);
  for (const [key, value] of entries) {
    record[key] = value;
  }
  return record;
}
