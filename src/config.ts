import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';
import { fieldProblems } from './records/issues.ts';

const margin = z.strictObject({
  margin: z
    .number()
    .min(0)
    .optional()
    .describe('How far below the baseline the candidate may fall and still count as non-inferior.'),
});
const tolerance = z.strictObject({
  tolerance: z
    .number()
    .min(0)
    .optional()
    .describe('Relative increase that fails the gate when the whole interval lies above it.'),
});
const off = z.literal('off');
const offOrAnObject = { error: 'must be "off" or an object' };

/** The configuration file: every key optional, unknown keys are errors. */
export const configSchema = z
  .strictObject({
    $schema: z.string().optional(),
    alpha: z
      .number()
      .gt(0)
      .lt(1)
      .optional()
      .describe(
        'Significance level, also 1 − the level of intervals and noise bands. Default 0.05.',
      ),
    failOn: z
      .enum(['worse', 'different'])
      .optional()
      .describe('The verdict from which the gate fails. Default worse.'),
    allowMixedFingerprints: z
      .boolean()
      .optional()
      .describe('Accept counted runs of one setup that carry different fingerprints.'),
    measures: z
      .strictObject({
        resolved: z
          .strictObject(margin.shape, {
            error: (issue) =>
              issue.code === 'invalid_type'
                ? 'must be an object; resolved cannot be off'
                : undefined,
          })
          .optional()
          .describe('Margin as a fraction of tasks. Default 0.05.'),
        tests_broken: z
          .union([margin, off], offOrAnObject)
          .optional()
          .describe('Margin in tests. Default 0.'),
        quality: z
          .union([margin, off], offOrAnObject)
          .optional()
          .describe('Margin in score. Default 0.'),
        cost: z.union([tolerance, off], offOrAnObject).optional().describe('No default tolerance.'),
        time: z.union([tolerance, off], offOrAnObject).optional().describe('No default tolerance.'),
      })
      .optional(),
  })
  .meta({ title: 'agent-eval-gate configuration' });

/** A parsed configuration file. */
export type Config = z.infer<typeof configSchema>;

/** Value of every setting a configuration file leaves out. */
export const DEFAULTS = {
  alpha: 0.05,
  failOn: 'worse',
  allowMixedFingerprints: false,
  margins: { resolved: 0.05, tests_broken: 0, quality: 0 },
} as const;

/** The file looked for in the working directory when `--config` is not given. */
const CONFIG_FILE = 'agent-eval-gate.json';

/**
 * Loads the configuration: `file` (relative to `cwd`) when given, else
 * `agent-eval-gate.json` in `cwd` if it exists, else an empty one. Every
 * problem is a line `<file>: <path>: <what is wrong>`.
 */
export function loadConfig(cwd: string, file?: string): { config: Config; errors: string[] } {
  const name = file ?? CONFIG_FILE;
  let text: string;
  try {
    text = readFileSync(resolve(cwd, name), 'utf8');
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? String(error.code) : 'unknown error';
    if (file === undefined && code === 'ENOENT') return { config: {}, errors: [] };
    return { config: {}, errors: [`${name}: cannot read the file (${code})`] };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { config: {}, errors: [`${name}: $: not valid JSON`] };
  }
  const parsed = configSchema.safeParse(value);
  if (parsed.success) return { config: parsed.data, errors: [] };
  return {
    config: {},
    errors: fieldProblems(parsed.error, value).map(({ path, what }) => `${name}: ${path}: ${what}`),
  };
}
