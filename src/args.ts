import { parseArgs } from 'node:util';

export const USAGE = `Usage: agent-eval-gate <records.jsonl...> --baseline <setup> --candidate <setup> [options]

Compare two coding-agent setups on the same tasks and print one verdict:
better, worse, or only different.

Options:
  --baseline <setup>          setup to compare against
  --candidate <setup>         setup under test
  --reps <list>               repeats to include
  --config <file>             configuration file
  --format text|json|markdown output format
  --fail-on worse|different   verdict that fails the gate (default: worse)
  --allow-mixed-fingerprints  accept records with differing fingerprints
  -h, --help                  print this help
  -v, --version               print the version

Exit codes:
  0  the gate passed
  1  the gate failed
  2  invalid usage, input or configuration
`;

export type Command =
  | { readonly kind: 'help' }
  | { readonly kind: 'version' }
  | { readonly kind: 'error'; readonly message: string };

export function parseCommandLine(argv: readonly string[]): Command {
  if (argv.length === 0) {
    return { kind: 'error', message: 'missing records file' };
  }
  try {
    const { values } = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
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
    if (values.help) return { kind: 'help' };
    if (values.version) return { kind: 'version' };
    return { kind: 'error', message: 'comparing records is not implemented yet' };
  } catch (error) {
    return { kind: 'error', message: error instanceof Error ? error.message : String(error) };
  }
}
