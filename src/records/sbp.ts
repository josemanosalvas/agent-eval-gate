import { z } from 'zod';
import type { Run } from './types.ts';

/** The value of `schema` of the rows `orchestrator-bench` publishes. */
export const SBP_SCHEMA = 'plan-execute-evals/sbp-result@1';

const text = z.string().nullish();
const state = z.object({ commit: text, dirty: z.boolean().nullish() }).nullish();
const prompt = z.object({ sha256: text }).nullish();
const version = z.union([z.string(), z.number()]).nullish();

/** The fields of an sbp row the adapter reads; everything else is ignored. */
export const sbpRowSchema = z.object({
  run_id: z.string().min(1),
  arm: z.string().min(1),
  task: z.string().min(1),
  rep: z.int().min(1),
  started_at: z.string(),
  ended_at: z.string(),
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

// The agent never ran: no output token, no cost and an empty patch.
function isInfrastructureFailure(row: SbpRow): boolean {
  const output = (row.usage.by_model_phase ?? []).reduce((n, m) => n + (m.output ?? 0), 0);
  return output === 0 && row.usage.cost_usd_est === 0 && (row.patch?.bytes ?? 0) === 0;
}

const short = (hash: string | null | undefined) => hash?.slice(0, 12);

function fingerprintOf(row: SbpRow): Record<string, string> {
  const fingerprint: Record<string, string> = {};
  const set = (key: string, value: string | number | null | undefined) => {
    if (value !== null && value !== undefined) fingerprint[key] = String(value);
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
  const thinking = new Map<string, Set<string>>();
  for (const { phase, thinking: level } of runner?.loop?.seen ?? []) {
    if (level) thinking.set(phase, (thinking.get(phase) ?? new Set()).add(level));
  }
  for (const [phase, levels] of thinking) set(`thinking_${phase}`, [...levels].sort().join('+'));
  set('price_table', row.usage.price_table);
  set('planner_prompt', short(variant?.planner_prompt?.sha256));
  set('executor_prompt', short(variant?.executor_prompt?.sha256));
  set('prompt_version', variant?.prompt_version);
  set('env_version', variant?.env_version);
  set('bash_guard', variant?.bash_guard);
  set('benchmark', benchmark?.name);
  set('benchmark_commit', short(benchmark?.commit));
  return fingerprint;
}

/**
 * Turns the rows of one file into runs, one per run id. Rows with the same start and end
 * are one agent session and its last row is its grade; the first session that was not an
 * infrastructure failure counts and later ones are set aside. A run id with no real
 * session becomes an `infra_error` run.
 */
export function adaptSbpRows(entries: readonly SbpEntry[], file: string): Run[] {
  const byRunId = new Map<string, Map<string, SbpEntry>>();
  for (const entry of entries) {
    const sessions = byRunId.get(entry.row.run_id) ?? new Map<string, SbpEntry>();
    sessions.set(session(entry.row), entry);
    byRunId.set(entry.row.run_id, sessions);
  }
  const runs: Run[] = [];
  for (const sessions of byRunId.values()) {
    const grades = [...sessions.values()];
    const counted = grades.find((g) => !isInfrastructureFailure(g.row));
    const { row, line } = counted ?? grades[grades.length - 1]!;
    const status = !counted ? 'infra_error' : row.void != null ? 'void' : 'ok';
    runs.push({
      setup: row.arm,
      task: row.task,
      rep: row.rep,
      status,
      resolved: status === 'ok' ? row.resolved : null,
      costUsd: row.usage.cost_usd_est,
      wallClockS: row.wall_clock_ms / 1000,
      testsBroken: null,
      quality: null,
      fingerprint: fingerprintOf(row),
      source: { file, line },
    });
  }
  return runs;
}
