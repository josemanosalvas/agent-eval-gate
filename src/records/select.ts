import type { Problem, Run } from './types.ts';

/** What a comparison can measure; `resolved` always, the others when every counted run has them. */
export type Measure = 'resolved' | 'tests_broken' | 'quality' | 'cost' | 'time';

/** How many runs of a setup there are, by status, and what each counted run shipped. */
export interface SetupSummary {
  readonly name: string;
  readonly reps: readonly number[];
  readonly runs: { readonly ok: number; readonly void: number; readonly infraError: number };
  readonly fingerprints: readonly {
    readonly fingerprint: Readonly<Record<string, string>>;
    readonly runs: number;
  }[];
}

/** The counted (`ok`) runs of one task in both setups, by repeat. */
export interface TaskRuns {
  readonly task: string;
  readonly baseline: readonly Run[];
  readonly candidate: readonly Run[];
}

/** Two setups on the same tasks, validated and paired. */
export interface Comparison {
  readonly baseline: SetupSummary;
  readonly candidate: SetupSummary;
  readonly tasks: readonly TaskRuns[];
  readonly measures: readonly Measure[];
}

const SHOWN = 10;

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const sorted = (items: Iterable<string>) => [...items].sort(byText);
const listed = (items: readonly string[]) =>
  items.length > SHOWN
    ? `${items.slice(0, SHOWN).join(', ')} and ${items.length - SHOWN} more`
    : items.join(', ');
const where = (run: Run) => `${run.source.file}:${run.source.line}`;
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

const OPTIONAL_MEASURES = [
  { measure: 'tests_broken', field: 'tests_broken', get: (r: Run) => r.testsBroken },
  { measure: 'quality', field: 'quality', get: (r: Run) => r.quality },
  { measure: 'cost', field: 'cost_usd', get: (r: Run) => r.costUsd },
  { measure: 'time', field: 'wall_clock_s', get: (r: Run) => r.wallClockS },
] as const;

interface Side {
  readonly name: string;
  readonly runs: readonly Run[];
  readonly ok: readonly Run[];
  readonly tasks: ReadonlySet<string>;
}

// Differences between the fingerprints of the counted runs, as "key: value (runs), …" lines.
function fingerprintDifferences(summary: SetupSummary): string[] {
  const keys = sorted(new Set(summary.fingerprints.flatMap((f) => Object.keys(f.fingerprint))));
  return keys.flatMap((key) => {
    const runsByValue = new Map<string, number>();
    for (const { fingerprint, runs } of summary.fingerprints) {
      const value = fingerprint[key] ?? '(absent)';
      runsByValue.set(value, (runsByValue.get(value) ?? 0) + runs);
    }
    if (runsByValue.size < 2) return [];
    const values = [...runsByValue].map(([value, runs]) => `${value} (${count(runs, 'run')})`);
    return [`${key}: ${values.join(', ')}`];
  });
}

function summarize(side: Side): SetupSummary {
  const groups = new Map<string, { fingerprint: Readonly<Record<string, string>>; runs: number }>();
  for (const run of side.ok) {
    const key = JSON.stringify(Object.entries(run.fingerprint).sort(([a], [b]) => byText(a, b)));
    const group = groups.get(key) ?? { fingerprint: run.fingerprint, runs: 0 };
    group.runs += 1;
    groups.set(key, group);
  }
  const countOf = (status: Run['status']) => side.runs.filter((r) => r.status === status).length;
  return {
    name: side.name,
    reps: [...new Set(side.runs.map((r) => r.rep))].sort((a, b) => a - b),
    runs: { ok: side.ok.length, void: countOf('void'), infraError: countOf('infra_error') },
    fingerprints: [...groups.values()].sort((a, b) => b.runs - a.runs),
  };
}

/**
 * Picks the baseline and candidate setups out of `runs` (optionally only some repeats)
 * and checks that the comparison is sound. `comparison` is null when any problem is an error.
 */
export function selectComparison(
  runs: readonly Run[],
  options: {
    baseline: string;
    candidate: string;
    reps?: readonly number[];
    allowMixedFingerprints?: boolean;
  },
): { comparison: Comparison | null; problems: Problem[] } {
  const problems: Problem[] = [];
  const error = (code: string, message: string) =>
    problems.push({ severity: 'error', code, message });
  const warning = (code: string, message: string) =>
    problems.push({ severity: 'warning', code, message });

  const present = sorted(new Set(runs.map((r) => r.setup)));
  for (const [role, name] of [
    ['baseline', options.baseline],
    ['candidate', options.candidate],
  ] as const) {
    if (!present.includes(name)) {
      error(
        'unknown-setup',
        `${role} setup "${name}" is not in the records; setups present: ${present.join(', ') || 'none'}`,
      );
    }
  }
  if (options.baseline === options.candidate) {
    error(
      'unknown-setup',
      `baseline and candidate are both "${options.baseline}"; name two different setups`,
    );
  }
  if (problems.length > 0) return { comparison: null, problems };

  const sideOf = (name: string): Side => {
    const own = runs.filter(
      (r) => r.setup === name && (!options.reps || options.reps.includes(r.rep)),
    );
    const ok = own.filter((r) => r.status === 'ok');
    return { name, runs: own, ok, tasks: new Set(own.map((r) => r.task)) };
  };
  const sides = [sideOf(options.baseline), sideOf(options.candidate)] as const;
  const [baseline, candidate] = sides;

  for (const side of sides) {
    if (side.runs.length === 0) {
      error(
        'no-valid-run',
        `setup "${side.name}" has no runs at the selected repeats (${options.reps?.join(', ')})`,
      );
    }
    const seen = new Map<string, Run[]>();
    for (const run of side.runs) {
      const key = `${run.task}\n${run.rep}`;
      seen.set(key, [...(seen.get(key) ?? []), run]);
    }
    const duplicates = [...seen.values()]
      .filter((group) => group.length > 1)
      .map(
        (group) => `${group[0]!.task} repeat ${group[0]!.rep} (${group.map(where).join(' and ')})`,
      );
    if (duplicates.length > 0) {
      error(
        'duplicate-run',
        `setup "${side.name}" has several runs of the same task and repeat: ${listed(duplicates)}`,
      );
    }

    // Every task needs the same repeats, or the repeats are not comparable.
    const repsByTask = new Map<string, Set<number>>();
    for (const run of side.runs) {
      repsByTask.set(run.task, (repsByTask.get(run.task) ?? new Set()).add(run.rep));
    }
    const signatures = new Set(
      [...repsByTask.values()].map((s) => [...s].sort((a, b) => a - b).join(',')),
    );
    if (signatures.size > 1) {
      const allReps = [...new Set(side.runs.map((r) => r.rep))].sort((a, b) => a - b);
      const common = allReps.filter((rep) => [...repsByTask.values()].every((s) => s.has(rep)));
      const tasksPerRep = allReps
        .map(
          (rep) =>
            `repeat ${rep}: ${count([...repsByTask.values()].filter((s) => s.has(rep)).length, 'task')}`,
        )
        .join(', ');
      const extras = [...repsByTask].filter(([, reps]) => reps.size > common.length);
      const failedFirst = extras.every(([task, reps]) => {
        const lowest = Math.min(...reps);
        return !side.runs.some(
          (r) => r.task === task && r.rep === lowest && r.status === 'ok' && r.resolved === true,
        );
      });
      const use = `--reps ${common.join(',')}`;
      if (common.length > 0 && failedFirst) {
        error(
          'selective-reruns',
          `setup "${side.name}": ${count(extras.length, 'task')} of ${repsByTask.size} have extra repeats (${tasksPerRep}), and all of them were unresolved at their lowest repeat. Repeats made only on failed tasks bias the comparison; compare only the repeats every task has with ${use}`,
        );
      } else {
        error(
          'unbalanced-repeats',
          `setup "${side.name}": tasks have different repeats (${tasksPerRep}). Every task needs the same repeats${common.length > 0 ? `; compare only the repeats every task has with ${use}` : ''}`,
        );
      }
    }

    const without = sorted(side.tasks).filter((t) => !side.ok.some((r) => r.task === t));
    if (without.length > 0) {
      error(
        'no-valid-run',
        `setup "${side.name}": ${count(without.length, 'task')} without a counted (ok) run: ${listed(without)}`,
      );
    }
  }

  const missing = (from: Side, other: Side) =>
    sorted(from.tasks).filter((t) => !other.tasks.has(t));
  const missingInCandidate = missing(baseline, candidate);
  const missingInBaseline = missing(candidate, baseline);
  if (missingInCandidate.length > 0 || missingInBaseline.length > 0) {
    const side = (name: string, tasks: readonly string[]) =>
      `${count(tasks.length, 'task')} missing in "${name}"${tasks.length > 0 ? `: ${listed(tasks)}` : ''}`;
    error(
      'task-mismatch',
      `the setups do not cover the same tasks ("${baseline.name}" has ${baseline.tasks.size}, "${candidate.name}" has ${candidate.tasks.size}); ${side(candidate.name, missingInCandidate)}; ${side(baseline.name, missingInBaseline)}`,
    );
  }

  const measures: Measure[] = ['resolved'];
  const allOk = [...baseline.ok, ...candidate.ok];
  for (const { measure, field, get } of OPTIONAL_MEASURES) {
    const withValue = allOk.filter((r) => get(r) !== null).length;
    if (withValue === allOk.length && withValue > 0) {
      measures.push(measure);
    } else if (withValue > 0) {
      const share = (side: Side) =>
        `${side.ok.filter((r) => get(r) !== null).length} of ${side.ok.length} in "${side.name}"`;
      error(
        'partial-measure',
        `${field} is present on only some counted runs (${share(baseline)}; ${share(candidate)}). Give it on every ok run of both setups, or remove it from all`,
      );
    }
  }

  const suspect = allOk.filter((r) => r.resolved === false && r.costUsd === 0);
  if (suspect.length > 0) {
    error(
      'suspect-infra-failure',
      `${count(suspect.length, 'ok run')} unresolved with cost_usd 0 look like an infrastructure failure recorded as a task failure; mark them status "infra_error": ${listed(suspect.map(where))}`,
    );
  }

  for (const { measure, field, get } of OPTIONAL_MEASURES) {
    if (measure !== 'cost' && measure !== 'time') continue;
    if (!measures.includes(measure)) continue;
    for (const side of sides) {
      if (side.ok.reduce((total, r) => total + (get(r) ?? 0), 0) === 0) {
        error(
          'zero-total',
          `setup "${side.name}": ${field} sums to 0 over its ok runs, so ${measure} cannot be compared`,
        );
      }
    }
  }

  const summaries = [summarize(baseline), summarize(candidate)] as const;
  for (const summary of summaries) {
    const differences = fingerprintDifferences(summary);
    if (differences.length > 0) {
      const message = `setup "${summary.name}": counted runs carry ${summary.fingerprints.length} different fingerprints. ${differences.join('; ')}`;
      if (options.allowMixedFingerprints) warning('mixed-fingerprints', message);
      else
        error(
          'mixed-fingerprints',
          `${message}. Compare runs of one fingerprint, or pass --allow-mixed-fingerprints`,
        );
    }
    if (summary.runs.void > 0 || summary.runs.infraError > 0) {
      warning(
        'excluded-runs',
        `setup "${summary.name}": ${summary.runs.void} void and ${summary.runs.infraError} infra_error runs are not counted`,
      );
    }
  }

  if (problems.some((p) => p.severity === 'error')) return { comparison: null, problems };

  const okByTask = (side: Side, task: string) =>
    side.ok.filter((r) => r.task === task).sort((a, b) => a.rep - b.rep);
  return {
    comparison: {
      baseline: summaries[0],
      candidate: summaries[1],
      tasks: sorted(baseline.tasks).map((task) => ({
        task,
        baseline: okByTask(baseline, task),
        candidate: okByTask(candidate, task),
      })),
      measures,
    },
    problems,
  };
}
