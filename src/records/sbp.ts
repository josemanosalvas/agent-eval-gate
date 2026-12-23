import { z } from 'zod';
import { plainRecord } from './plain.ts';
import type { Run } from './types.ts';

/**
 * The value of `schema` on the result rows `orchestrator-bench` publishes. They are called
 * sbp rows here, after its SWE-bench Pro runner.
 */
export const SBP_SCHEMA = 'plan-execute-evals/sbp-result@1';

const text = z.string().nullish();

// A date and time as the benchmark writes it; without an offset the time is local.
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/;
const timeOf = (value: string) => (TIME.test(value) ? Date.parse(value) : Number.NaN);
const aTime = z.string().refine((value) => !Number.isNaN(timeOf(value)), {
  error: 'must be a date and time such as 2030-01-01T10:00:00Z',
});
const state = z.object({ commit: text, dirty: z.boolean().nullish() }).nullish();
const prompt = z.object({ sha256: text }).nullish();
const version = z.union([z.string(), z.number()]).nullish();

/** The fields of an sbp row the adapter reads; everything else is ignored. */
export const sbpRowSchema = z.object({
  run_id: z.string().min(1),
  arm: z.string().min(1),
  task: z.string().min(1),
  rep: z.int().min(1),
  started_at: aTime,
  ended_at: z.string(),
  graded_at: aTime.optional(),
  wall_clock_ms: z.number().min(0),
  resolved: z.boolean(),
  void: text,
  usage: z.object({
    cost_usd_est: z.number().min(0),
    price_table: text,
    by_model_phase: z.array(z.object({ output: z.number().nullish() })).nullish(),
  }),
  patch: z.object({ bytes: z.number().nullish() }).nullish(),
  benchmark: z.object({ name: text, commit: text }).nullish(),
  runner: z
    .object({
      models: z.object({ planner: text, executor: text }).nullish(),
      loop: z
        .object({
          seen: z.array(z.object({ phase: z.string(), thinking: text })).nullish(),
        })
        .nullish(),
    })
    .nullish(),
  variant: z
    .object({
      bash_guard: text,
      planner_prompt: prompt,
      executor_prompt: prompt,
      prompt_version: version,
      env_version: version,
    })
    .nullish(),
  versions: z
    .object({
      repo: state,
      harness: state,
      extension: state,
      pi: text,
      t3: text,
      antigravity: text,
    })
    .nullish(),
});

export type SbpRow = z.output<typeof sbpRowSchema>;

/** A validated row and the line it came from. */
export interface SbpEntry {
  readonly row: SbpRow;
  readonly line: number;
}

const session = (row: SbpRow) => `${row.started_at}|${row.ended_at}`;

// When a row was graded; a row without a time ranks before every row with one.
const gradedAt = (row: SbpRow) =>
  row.graded_at === undefined ? Number.NEGATIVE_INFINITY : timeOf(row.graded_at);

// The agent never ran: no output token, no cost and an empty patch.
function isInfrastructureFailure(row: SbpRow): boolean {
  const output = (row.usage.by_model_phase ?? []).reduce((n, m) => n + (m.output ?? 0), 0);
  return output === 0 && row.usage.cost_usd_est === 0 && (row.patch?.bytes ?? 0) === 0;
}

const short = (hash: string | null | undefined) => hash?.slice(0, 12);

/** The thinking levels a session showed, by phase; a phase it never reached has none. */
function thinkingOf(row: SbpRow): Map<string, string> {
  const levels = new Map<string, Set<string>>();
  for (const { phase, thinking } of row.runner?.loop?.seen ?? []) {
    if (thinking) levels.set(phase, (levels.get(phase) ?? new Set()).add(thinking));
  }
  return new Map([...levels].map(([phase, seen]) => [phase, [...seen].sort().join('+')]));
}

/**
 * The thinking level of each phase on which every session of an arm that reached it agrees.
 * A session that stopped before a phase shows no level for it: the level is unknown, not
 * different, so the run takes this one.
 */
function agreedThinking(rows: readonly SbpRow[]): Map<string, Map<string, string>> {
  const shown = new Map<string, Map<string, Set<string>>>();
  for (const row of rows) {
    const phases = shown.get(row.arm) ?? new Map<string, Set<string>>();
    for (const [phase, level] of thinkingOf(row)) {
      phases.set(phase, (phases.get(phase) ?? new Set()).add(level));
    }
    shown.set(row.arm, phases);
  }
  return new Map(
    [...shown].map(([arm, phases]) => [
      arm,
      new Map(
        [...phases].flatMap(([phase, levels]): [string, string][] =>
          levels.size === 1 ? [[phase, [...levels][0]!]] : [],
        ),
      ),
    ]),
  );
}

function fingerprintOf(row: SbpRow, agreed: ReadonlyMap<string, string>): Record<string, string> {
  const entries: [string, string][] = [];
  const set = (key: string, value: string | number | null | undefined) => {
    if (value !== null && value !== undefined) entries.push([key, String(value)]);
  };
  const commit = (s: { commit?: string | null; dirty?: boolean | null } | null | undefined) =>
    s?.commit ? `${short(s.commit)}${s.dirty ? '+dirty' : ''}` : undefined;
  const { versions, runner, variant, benchmark } = row;
  set('harness', commit(versions?.harness ?? versions?.repo));
  set('extension', commit(versions?.extension));
  set('pi', versions?.pi);
  set('t3', versions?.t3);
  set('antigravity', versions?.antigravity);
  set('planner', runner?.models?.planner);
  set('executor', runner?.models?.executor);
  for (const [phase, level] of new Map([...agreed, ...thinkingOf(row)])) {
    set(`thinking_${phase}`, level);
  }
  set('price_table', row.usage.price_table);
  set('planner_prompt', short(variant?.planner_prompt?.sha256));
  set('executor_prompt', short(variant?.executor_prompt?.sha256));
  set('prompt_version', variant?.prompt_version);
  set('env_version', variant?.env_version);
  set('bash_guard', variant?.bash_guard);
  set('benchmark', benchmark?.name);
  set('benchmark_commit', short(benchmark?.commit));
  return plainRecord(entries);
}

/** One agent session of a run id: its row graded last is its grade. */
interface Session {
  grade: SbpEntry;
  readonly firstLine: number;
  readonly started: number;
}

/**
 * Turns the rows of one file into runs, one per run id. Rows with the same start and end
 * are one agent session and its grade is the row with the latest `graded_at` (rows without
 * one rank first, ties go to the later line); the earliest session by `started_at`
 * (ties by first line) that was not an infrastructure failure counts and later ones are set
 * aside, wherever they stand in the file. A run id with no real session becomes an
 * `infra_error` run, taken from its latest session. A run that never reached a phase takes
 * the thinking level the other runs of its arm show for it, when they all show one.
 */
export function adaptSbpRows(entries: readonly SbpEntry[], file: string): Run[] {
  const byRunId = new Map<string, Map<string, Session>>();
  for (const entry of entries) {
    const sessions = byRunId.get(entry.row.run_id) ?? new Map<string, Session>();
    const key = session(entry.row);
    const known = sessions.get(key);
    if (known) {
      if (gradedAt(entry.row) >= gradedAt(known.grade.row)) known.grade = entry;
    } else {
      sessions.set(key, {
        grade: entry,
        firstLine: entry.line,
        started: timeOf(entry.row.started_at),
      });
    }
    byRunId.set(entry.row.run_id, sessions);
  }
  const graded = [...byRunId.values()].map((sessions) => {
    const ordered = [...sessions.values()].sort(
      (a, b) => a.started - b.started || a.firstLine - b.firstLine,
    );
    const counted = ordered.find((s) => !isInfrastructureFailure(s.grade.row));
    return { ...(counted ?? ordered[ordered.length - 1]!).grade, real: counted !== undefined };
  });
  const agreed = agreedThinking(graded.map(({ row }) => row));
  return graded.map(({ row, line, real }): Run => {
    const status = !real ? 'infra_error' : row.void != null ? 'void' : 'ok';
    return {
      setup: row.arm,
      task: row.task,
      rep: row.rep,
      status,
      resolved: status === 'ok' ? row.resolved : null,
      costUsd: row.usage.cost_usd_est,
      wallClockS: row.wall_clock_ms / 1000,
      testsBroken: null,
      quality: null,
      fingerprint: fingerprintOf(row, agreed.get(row.arm)!),
      source: { file, line },
    };
  });
}
