/** Whether a run counts: only `ok` runs do; `void` broke a rule; `infra_error` never ran the agent. */
export type RunStatus = 'ok' | 'void' | 'infra_error';

/** One run of one setup on one task, in the neutral form every input format is read into. */
export interface Run {
  readonly setup: string;
  readonly task: string;
  readonly rep: number;
  readonly status: RunStatus;
  /** Null unless the status is `ok`. */
  readonly resolved: boolean | null;
  readonly costUsd: number | null;
  readonly wallClockS: number | null;
  readonly testsBroken: number | null;
  readonly quality: number | null;
  /** What was shipped (harness, model, thinking level, prompt hashes…), values as strings. */
  readonly fingerprint: Readonly<Record<string, string>>;
  readonly source: { readonly file: string; readonly line: number };
}

/** Something wrong with the input; an `error` stops the comparison. */
export interface Problem {
  readonly severity: 'error' | 'warning';
  readonly code: string;
  readonly message: string;
}
