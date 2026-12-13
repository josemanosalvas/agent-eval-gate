import { readFileSync } from 'node:fs';
import type { z } from 'zod';
import { fieldProblems } from './issues.ts';
import { plainRecord } from './plain.ts';
import { RUN_SCHEMA, runSchema } from './run-schema.ts';
import { SBP_SCHEMA, adaptSbpRows, sbpRowSchema, type SbpEntry } from './sbp.ts';
import type { Problem, Run } from './types.ts';

const SHOWN_PER_KIND = 10;

const FINGERPRINT_TYPE = 'must be a string, number or boolean';
const isScalar = (value: unknown) =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

function describeSchema(value: unknown): string {
  return typeof value === 'string' ? JSON.stringify(value.slice(0, 40)) : `of type ${typeof value}`;
}

function readFile(file: string, runs: Run[], problems: Problem[]): void {
  let content: string;
  try {
    content = readFileSync(file, 'utf8');
  } catch (error) {
    const reason = error instanceof Error && 'code' in error ? String(error.code) : 'unknown error';
    problems.push({
      severity: 'error',
      code: 'unreadable-file',
      message: `${file}: cannot read the file (${reason})`,
    });
    return;
  }

  // A byte order mark is not part of the first line.
  if (content.charCodeAt(0) === 0xfeff) content = content.slice(1);

  const counts = new Map<string, { code: string; text: string; n: number }>();
  const report = (line: number, code: string, path: string, what: string) => {
    const key = `${code}|${path}|${what}`;
    const entry = counts.get(key) ?? { code, text: `${path}: ${what}`, n: 0 };
    entry.n += 1;
    counts.set(key, entry);
    if (entry.n <= SHOWN_PER_KIND) {
      problems.push({ severity: 'error', code, message: `${file}:${line}: ${path}: ${what}` });
    }
  };
  const sbpRows: SbpEntry[] = [];

  content.split('\n').forEach((text, index) => {
    const line = index + 1;
    if (!text.trim()) return;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      report(line, 'invalid-json', '$', 'not valid JSON');
      return;
    }
    const schema =
      typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as { schema?: unknown }).schema
        : undefined;
    if (schema !== undefined && schema !== null && schema !== RUN_SCHEMA && schema !== SBP_SCHEMA) {
      report(
        line,
        'unsupported-schema',
        'schema',
        `unsupported schema ${describeSchema(schema)}; supported: ${RUN_SCHEMA}, ${SBP_SCHEMA}`,
      );
      return;
    }
    const invalid = (error: z.ZodError) => {
      for (const { path, what } of fieldProblems(error, value)) {
        report(line, 'invalid-record', path, what);
      }
    };
    if (schema === SBP_SCHEMA) {
      const parsed = sbpRowSchema.safeParse(value);
      if (parsed.success) sbpRows.push({ row: parsed.data, line });
      else invalid(parsed.error);
      return;
    }
    const parsed = runSchema.safeParse(value);
    if (!parsed.success) {
      invalid(parsed.error);
      return;
    }
    const run = parsed.data;
    // The schema drops a `__proto__` key, so the fingerprint is read from the line itself.
    const shipped = (value as { fingerprint?: Record<string, unknown> | null }).fingerprint;
    if (shipped && Object.hasOwn(shipped, '__proto__') && !isScalar(shipped['__proto__'])) {
      report(line, 'invalid-record', 'fingerprint.__proto__', FINGERPRINT_TYPE);
      return;
    }
    runs.push({
      setup: run.setup,
      task: run.task,
      rep: run.rep,
      status: run.status,
      resolved: run.status === 'ok' ? (run.resolved ?? null) : null,
      costUsd: run.cost_usd ?? null,
      wallClockS: run.wall_clock_s ?? null,
      testsBroken: run.tests_broken ?? null,
      quality: run.quality ?? null,
      fingerprint: plainRecord(Object.entries(shipped ?? {}).map(([key, v]) => [key, String(v)])),
      source: { file, line },
    });
  });

  for (const { code, text, n } of counts.values()) {
    if (n > SHOWN_PER_KIND) {
      problems.push({
        severity: 'error',
        code,
        message: `${file}: and ${n - SHOWN_PER_KIND} more like ${text}`,
      });
    }
  }
  runs.push(...adaptSbpRows(sbpRows, file));
}

/**
 * Reads JSONL files of run records (neutral `agent-eval-gate/run@1` or
 * `plan-execute-evals/sbp-result@1`) into runs. Every bad line is a problem
 * `<file>:<line>: <field path>: <what is wrong>`; reading goes on past them.
 */
export function readRuns(files: readonly string[]): { runs: Run[]; problems: Problem[] } {
  const runs: Run[] = [];
  const problems: Problem[] = [];
  for (const file of files) readFile(file, runs, problems);
  return { runs, problems };
}
