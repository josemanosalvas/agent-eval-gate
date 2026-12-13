import type { Problem, Run } from './types.ts';

/** What a comparison can measure; `resolved` always, the others when every counted run has them. */
export type Measure = 'resolved' | 'tests_broken' | 'quality' | 'cost' | 'time';

/** How many runs of a setup there are, by status, and what each counted run shipped. */
export interface SetupSummary {
  readonly name: string;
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
const agree = (n: number, singular: string, plural: string) => (n === 1 ? singular : plural);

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
  /** Every run of a task, in the order of the input. */
  readonly byTask: ReadonlyMap<string, readonly Run[]>;
  /** The tasks that have at least one counted run, with those runs by repeat. */
  readonly okByTask: ReadonlyMap<string, readonly Run[]>;
  readonly tasks: ReadonlySet<string>;
}

// Differences between the fingerprints of the counted runs, as "key: value (runs), …" lines.
// Keys are plain data: a key such as `constructor` or `__proto__` is not special.
function fingerprintDifferences(summary: SetupSummary): string[] {
  const groups = summary.fingerprints.map(
    ({ fingerprint, runs }) => [new Map(Object.entries(fingerprint)), runs] as const,
  );
  const keys = sorted(new Set(groups.flatMap(([fingerprint]) => [...fingerprint.keys()])));
  return keys.flatMap((key) => {
    const runsByValue = new Map<string, number>();
    for (const [fingerprint, runs] of groups) {
      const value = fingerprint.get(key) ?? '(absent)';
      runsByValue.set(value, (runsByValue.get(value) ?? 0) + runs);
    }
    if (runsByValue.size < 2) return [];
    const values = [...runsByValue].map(([value, runs]) => `${value} (${count(runs, 'run')})`);
    return [`${key}: ${values.join(', ')}`];
  });
}

function summarize(side: Side): SetupSummary {
  const groups = new Map<
    string,
    { fingerprint: Readonly<Record<string, string>>; text: string; runs: number }
  >();
  for (const run of side.ok) {
    const text = JSON.stringify(Object.entries(run.fingerprint).sort(([a], [b]) => byText(a, b)));
    const group = groups.get(text) ?? { fingerprint: run.fingerprint, text, runs: 0 };
    group.runs += 1;
    groups.set(text, group);
  }
  const countOf = (status: Run['status']) => side.runs.filter((r) => r.status === status).length;
  return {
    name: side.name,
    runs: { ok: side.ok.length, void: countOf('void'), infraError: countOf('infra_error') },
    fingerprints: [...groups.values()]
      .sort((a, b) => b.runs - a.runs || byText(a.text, b.text))
      .map(({ fingerprint, runs }) => ({ fingerprint, runs })),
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
    /** Measures the configuration switches off: they are neither checked nor compared. */
    switchedOff?: readonly Measure[];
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

  const reps = options.reps ? new Set(options.reps) : null;
  const sideOf = (name: string): Side => {
    const own = runs.filter((r) => r.setup === name && (!reps || reps.has(r.rep)));
    const ok = own.filter((r) => r.status === 'ok');
    const byTaskOf = (list: readonly Run[]) => {
      const byTask = new Map<string, Run[]>();
      for (const run of list) {
        const group = byTask.get(run.task);
        if (group) group.push(run);
        else byTask.set(run.task, [run]);
      }
      return byTask;
    };
    const byTask = byTaskOf(own);
    return { name, runs: own, ok, byTask, okByTask: byTaskOf(ok), tasks: new Set(byTask.keys()) };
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
      const key = JSON.stringify([run.task, run.rep]);
      const group = seen.get(key);
      if (group) group.push(run);
      else seen.set(key, [run]);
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
    for (const [task, taskRuns] of side.byTask) {
      repsByTask.set(task, new Set(taskRuns.map((r) => r.rep)));
    }
    const repSets = [...repsByTask.values()];
    const signatures = new Set(repSets.map((s) => [...s].sort((a, b) => a - b).join(',')));
    if (signatures.size > 1) {
      const allReps = [...new Set(side.runs.map((r) => r.rep))].sort((a, b) => a - b);
      const common = allReps.filter((rep) => repSets.every((s) => s.has(rep)));
      const tasksPerRep = allReps
        .map((rep) => `repeat ${rep}: ${count(repSets.filter((s) => s.has(rep)).length, 'task')}`)
        .join(', ');
      const extras = [...repsByTask].filter(([, taskReps]) => taskReps.size > common.length);
      // What each extra task's lowest repeat was, unless one of them was resolved.
      const atLowest = new Map<string, number>();
      let failedFirst = true;
      for (const [task, taskReps] of extras) {
        const lowest = Math.min(...taskReps);
        const first = side.byTask.get(task)!.filter((r) => r.rep === lowest);
        if (first.some((r) => r.status === 'ok' && r.resolved === true)) {
          failedFirst = false;
          break;
        }
        const outcome = first[0]!.status === 'ok' ? 'unresolved' : first[0]!.status;
        atLowest.set(outcome, (atLowest.get(outcome) ?? 0) + 1);
      }
      const use = `--reps ${common.join(',')}`;
      if (common.length > 0 && failedFirst) {
        const outcomes = ['unresolved', 'void', 'infra_error']
          .filter((outcome) => atLowest.has(outcome))
          .map((outcome) => `${atLowest.get(outcome)} ${outcome}`)
          .join(', ');
        const lowest =
          extras.length === 1
            ? `its lowest repeat was ${atLowest.keys().next().value}`
            : `none of them was resolved at its lowest repeat (${outcomes})`;
        error(
          'selective-reruns',
          `setup "${side.name}": ${count(extras.length, 'task')} of ${repsByTask.size} ${agree(extras.length, 'has', 'have')} extra repeats (${tasksPerRep}), and ${lowest}. Repeats made only on failed tasks bias the comparison; compare only the repeats every task has with ${use}`,
        );
      } else {
        error(
          'unbalanced-repeats',
          `setup "${side.name}": tasks have different repeats (${tasksPerRep}). Every task needs the same repeats${common.length > 0 ? `; compare only the repeats every task has with ${use}` : ''}`,
        );
      }
    }

    const without = sorted(side.tasks).filter((t) => !side.okByTask.has(t));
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
  const counted = new Set(allOk);
  const switchedOff = new Set<Measure>(options.switchedOff);
  for (const { measure, field, get } of OPTIONAL_MEASURES) {
    if (switchedOff.has(measure)) continue;
    const withValue = allOk.filter((r) => get(r) !== null).length;
    if (withValue === 0) continue;
    if (withValue < allOk.length) {
      const share = (side: Side) =>
        `${side.ok.filter((r) => get(r) !== null).length} of ${side.ok.length} in "${side.name}"`;
      error(
        'partial-measure',
        `${field} is present on only some counted runs (${share(baseline)}; ${share(candidate)}). Give it on every ok run of both setups, or remove it from all`,
      );
      continue;
    }
    measures.push(measure);

    // Cost and time are compared as a ratio of totals. A zero on one counted run can leave
    // a total at 0 once a resample or a relabelling puts every zero on one side.
    if (measure !== 'cost' && measure !== 'time') continue;
    const zero = runs.filter((r) => counted.has(r) && !((get(r) ?? 0) > 0));
    if (zero.length === 0) continue;
    const unresolved = zero.filter((r) => r.resolved === false);
    const hint =
      measure === 'cost' && unresolved.length > 0
        ? ` ${count(unresolved.length, 'unresolved run')} of them ${agree(unresolved.length, 'looks', 'look')} like an infrastructure failure recorded as a task failure; give ${agree(unresolved.length, 'it', 'them')} status "infra_error".`
        : '';
    error(
      'zero-measure',
      `${field} is not above 0 on ${count(zero.length, 'counted run')}: ${listed(zero.map(where))}. ${measure} is compared as a ratio of totals, so every counted run needs a value above 0.${hint} Correct the records, or switch ${measure} off in the configuration ("measures": {"${measure}": "off"})`,
    );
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
        `setup "${summary.name}": ${count(summary.runs.void, 'void run')} and ${count(summary.runs.infraError, 'infra_error run')} are not counted`,
      );
    }
  }

  if (problems.some((p) => p.severity === 'error')) return { comparison: null, problems };

  const okByTask = (side: Side, task: string) =>
    [...side.okByTask.get(task)!].sort((a, b) => a.rep - b.rep);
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
