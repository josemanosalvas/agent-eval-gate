import type { z } from 'zod';

/** A count with its noun, pluralised: `1 task`, `2 tasks`. */
export const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** One field of a record that failed validation. */
export interface FieldProblem {
  readonly path: string;
  readonly what: string;
}

function valueAt(value: unknown, path: readonly PropertyKey[]): unknown {
  let current = value;
  for (const key of path) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<PropertyKey, unknown>)[key];
  }
  return current;
}

function scalar(value: unknown): string | null {
  if (typeof value === 'string') {
    return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value);
  }
  return typeof value === 'number' || typeof value === 'boolean' || value === null
    ? String(value)
    : null;
}

/** The failing fields of `error`, each with its path and the offending scalar value when there is one. */
export function fieldProblems(error: z.ZodError, input: unknown): FieldProblem[] {
  return error.issues.flatMap((issue): FieldProblem[] => {
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => ({
        path: [...issue.path, key].join('.'),
        what: 'unknown field',
      }));
    }
    const got = scalar(valueAt(input, issue.path));
    return [
      {
        path: issue.path.join('.') || '$',
        what: got === null ? issue.message : `${issue.message} (got ${got})`,
      },
    ];
  });
}
