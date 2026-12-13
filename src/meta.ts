import { readFileSync } from 'node:fs';

/** Process exit codes of the command line. */
export const ExitCode = {
  /** The gate passed. */
  Passed: 0,
  /** The gate failed. */
  Failed: 1,
  /** Invalid usage, input or configuration, or an internal error. */
  Usage: 2,
} as const;

export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode];

// src/ and dist/ both sit one level below the package root.
const manifest: unknown = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

/** The package version. */
export const VERSION: string =
  typeof manifest === 'object' &&
  manifest !== null &&
  'version' in manifest &&
  typeof manifest.version === 'string'
    ? manifest.version
    : '0.0.0';
