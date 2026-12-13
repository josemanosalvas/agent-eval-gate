import { parseCommandLine, USAGE, type Options } from './args.ts';
import { compare, gatePassed } from './compare.ts';
import { DEFAULTS, loadConfig } from './config.ts';
import { ExitCode, VERSION } from './meta.ts';
import { readRuns, selectComparison, type Problem } from './records/index.ts';
import { render } from './report.ts';

// The measures a configuration can switch off.
const MEASURES = ['tests_broken', 'quality', 'cost', 'time'] as const;

const errorLines = (problems: readonly Problem[]) =>
  problems.filter((p) => p.severity === 'error').map((p) => p.message);

function execute(
  options: Options,
  cwd: string,
  out: (text: string) => void,
  err: (text: string) => void,
): number {
  const { config, errors } = loadConfig(cwd, options.config);
  const failOn = options.failOn ?? config.failOn ?? DEFAULTS.failOn;
  const read = readRuns(options.files);
  // Errors in reading leave runs missing, so selecting among the rest would only add noise.
  const readErrors = errorLines(read.problems);
  const selected =
    readErrors.length > 0
      ? { comparison: null, problems: [] }
      : selectComparison(read.runs, {
          baseline: options.baseline,
          candidate: options.candidate,
          ...(options.reps === undefined ? {} : { reps: options.reps }),
          allowMixedFingerprints:
            options.allowMixedFingerprints ||
            (config.allowMixedFingerprints ?? DEFAULTS.allowMixedFingerprints),
          switchedOff: MEASURES.filter((measure) => config.measures?.[measure] === 'off'),
        });
  const problems = [...errors, ...readErrors, ...errorLines(selected.problems)];
  if (problems.length > 0 || selected.comparison === null) {
    err(`${problems.join('\n')}\n`);
    return ExitCode.Usage;
  }
  const result = compare(selected.comparison, config);
  const inputWarnings = [...read.problems, ...selected.problems]
    .filter((p) => p.severity === 'warning')
    .map((p) => p.message);
  out(
    render({ ...result, warnings: [...result.warnings, ...inputWarnings] }, options.format, failOn),
  );
  return gatePassed(result.verdict, failOn) ? ExitCode.Passed : ExitCode.Failed;
}

/**
 * Runs the command line `argv` and returns the exit code. The report goes to
 * `out`; with exit code 2 only `err` is written, one line per error, and an
 * unexpected error is one line `internal error: <message>`. The
 * configuration file is looked for in, and `--config` resolved against, `cwd`.
 */
export function run(
  argv: readonly string[],
  cwd: string,
  out: (text: string) => void,
  err: (text: string) => void,
): number {
  const command = parseCommandLine(argv);
  switch (command.kind) {
    case 'help':
      out(USAGE);
      return ExitCode.Passed;
    case 'version':
      out(`${VERSION}\n`);
      return ExitCode.Passed;
    case 'error':
      err(`${command.messages.map((m) => `agent-eval-gate: ${m}`).join('\n')}\n\n${USAGE}`);
      return ExitCode.Usage;
    case 'compare':
      try {
        return execute(command.options, cwd, out, err);
      } catch (error) {
        // Exit code 1 means the gate failed, so an unexpected error must not escape as one.
        if (error instanceof RangeError) {
          err(`agent-eval-gate: cannot compare these records: ${error.message}\n`);
        } else {
          const message = error instanceof Error ? error.message : String(error);
          err(`agent-eval-gate: internal error: ${message}\n`);
        }
        return ExitCode.Usage;
      }
  }
}
