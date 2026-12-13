import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Format } from './report.ts';

export const USAGE = `Usage: agent-eval-gate <records.jsonl...> --baseline <setup> --candidate <setup> [options]

Compare two coding-agent setups on the same tasks and print one verdict:
better, worse, or only different.

Options:
  --baseline <setup>          setup to compare against
  --candidate <setup>         setup under test
  --reps <list>               repeats to include, e.g. 1 or 1,2,3 (default: all)
  --config <file>             configuration file (default: ./agent-eval-gate.json if present)
  --format text|json|markdown output format (default: text)
  --fail-on worse|different   verdict that fails the gate (default: worse)
  --allow-mixed-fingerprints  accept records with differing fingerprints
  -h, --help                  print this help
  -v, --version               print the version

Exit codes:
  0  the gate passed
  1  the gate failed: the verdict is worse, or only different with --fail-on different
  2  invalid usage, input or configuration, or an internal error
`;

/** What a comparing command line asks for; the flags are absent unless given. */
export interface Options {
  readonly files: readonly string[];
  readonly baseline: string;
  readonly candidate: string;
  readonly reps?: readonly number[];
  readonly config?: string;
  readonly format: Format;
  readonly failOn?: 'worse' | 'different';
  readonly allowMixedFingerprints: boolean;
}

export type Command =
  | { readonly kind: 'help' }
  | { readonly kind: 'version' }
  | { readonly kind: 'compare'; readonly options: Options }
  | { readonly kind: 'error'; readonly messages: readonly string[] };

const isFormat = (value: string): value is Format => ['text', 'json', 'markdown'].includes(value);
const isFailOn = (value: string): value is 'worse' | 'different' =>
  value === 'worse' || value === 'different';
const REPS = /^[1-9]\d*(,[1-9]\d*)*$/;

/** Reads the command line; every usage error is reported, not only the first. */
export function parseCommandLine(argv: readonly string[]): Command {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      tokens: true,
      options: {
        baseline: { type: 'string' },
        candidate: { type: 'string' },
        reps: { type: 'string' },
        config: { type: 'string' },
        format: { type: 'string' },
        'fail-on': { type: 'string' },
        'allow-mixed-fingerprints': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
        version: { type: 'boolean', short: 'v' },
      },
    });
  } catch (error) {
    return { kind: 'error', messages: [error instanceof Error ? error.message : String(error)] };
  }
  const { values, positionals, tokens } = parsed;
  if (values.help) return { kind: 'help' };
  if (values.version) return { kind: 'version' };

  const { baseline, candidate, reps } = values;
  const format = values.format ?? 'text';
  const failOn = values['fail-on'];
  const messages: string[] = [];
  // A flag that takes one value must not be given twice: one of the two would be ignored.
  const given = new Map<string, string[]>();
  for (const token of tokens) {
    if (token.kind !== 'option' || token.value === undefined) continue;
    given.set(token.name, [...(given.get(token.name) ?? []), token.value]);
  }
  for (const [name, all] of given) {
    if (all.length > 1) {
      messages.push(`--${name} was given more than once (${all.join(', ')}); give it once`);
    }
  }
  // The same file twice would make every run a duplicate of itself.
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const file of positionals) {
    const path = resolve(file);
    if (seen.has(path) && !repeated.has(path)) {
      messages.push(`the records file "${file}" was given more than once`);
      repeated.add(path);
    }
    seen.add(path);
  }
  if (positionals.length === 0) messages.push('missing records file');
  if (baseline === undefined) messages.push('missing --baseline');
  if (candidate === undefined) messages.push('missing --candidate');
  if (!isFormat(format)) messages.push(`--format must be text, json or markdown, not "${format}"`);
  if (failOn !== undefined && !isFailOn(failOn)) {
    messages.push(`--fail-on must be worse or different, not "${failOn}"`);
  }
  if (reps !== undefined && !REPS.test(reps)) {
    messages.push(
      `--reps must be positive integers separated by commas, such as 1,2,3, not "${reps}"`,
    );
  }
  if (
    messages.length > 0 ||
    baseline === undefined ||
    candidate === undefined ||
    !isFormat(format) ||
    (failOn !== undefined && !isFailOn(failOn))
  ) {
    return { kind: 'error', messages };
  }
  return {
    kind: 'compare',
    options: {
      files: positionals,
      baseline,
      candidate,
      ...(reps === undefined ? {} : { reps: reps.split(',').map(Number) }),
      ...(values.config === undefined ? {} : { config: values.config }),
      format,
      ...(failOn === undefined ? {} : { failOn }),
      allowMixedFingerprints: values['allow-mixed-fingerprints'] === true,
    },
  };
}
