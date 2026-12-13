import { DEFAULTS, configSchema, type Config } from './config.ts';
import { apart, bootstrapText, changeText, halfWidthText, intervalText, pText } from './format.ts';
import type { Comparison, Measure, Run } from './records/index.ts';
import { fieldProblems } from './records/issues.ts';
import type { MeasureRow, Result, SetupInfo, Verdict } from './result.ts';
import {
  bettingEvidence,
  bettingLowerBound,
  bootstrap,
  exactBinaryTest,
  holm,
  informativeTasks,
  logRatioOfTotals,
  mean,
  meanDifference,
  noiseBand,
  permutationTest,
  smallestDetectableEffect,
  type TaskValues,
} from './stats/index.ts';

type Family = 'quality' | 'efficiency';

interface Definition {
  readonly family: Family;
  readonly lowerIsBetter: boolean;
  /** Statistic is the log ratio of totals rather than the mean difference. */
  readonly ratio: boolean;
  readonly value: (run: Run) => number | null;
}

const DEFINITIONS: Readonly<Record<Measure, Definition>> = {
  resolved: {
    family: 'quality',
    lowerIsBetter: false,
    ratio: false,
    value: (r) => (r.resolved === null ? null : Number(r.resolved)),
  },
  tests_broken: {
    family: 'quality',
    lowerIsBetter: true,
    ratio: false,
    value: (r) => r.testsBroken,
  },
  quality: { family: 'quality', lowerIsBetter: false, ratio: false, value: (r) => r.quality },
  cost: { family: 'efficiency', lowerIsBetter: true, ratio: true, value: (r) => r.costUsd },
  time: { family: 'efficiency', lowerIsBetter: true, ratio: true, value: (r) => r.wallClockS },
};

/** Slack for comparing a bound with a margin or tolerance that is the same number up to rounding. */
const EPSILON = 1e-9;

/** Detectable changes of resolved at or above this (100 points) are not shown. */
const UNDETECTABLE = 1;

/** The limits in force for one measure: a margin for quality measures, a tolerance for cost and time. */
interface Limits {
  readonly margin: number | null;
  readonly tolerance: number | null;
}

/**
 * Whether a quality measure is shown non-inferior within `margin`, and the
 * bound that decides it. For resolved the betting bound on the per-task
 * differences: shown when E(−margin) ≥ 2/alpha. For the others the harmful
 * end of the bootstrap interval against the margin; never shown without one.
 */
function nonInferiority(
  measure: Measure,
  tasks: readonly TaskValues[],
  interval: readonly [number, number] | null,
  margin: number | null,
  alpha: number,
): NonNullable<MeasureRow['nonInferiority']> {
  if (measure === 'resolved') {
    const diffs = tasks.map((t) => mean(t.candidate) - mean(t.baseline));
    const shown = margin !== null && bettingEvidence(diffs, -margin) >= 2 / alpha;
    return { bound: bettingLowerBound(diffs, alpha / 2), shown };
  }
  const lowerIsBetter = DEFINITIONS[measure].lowerIsBetter;
  const bound = interval === null ? null : lowerIsBetter ? interval[1] : interval[0];
  const shown =
    bound !== null &&
    margin !== null &&
    (lowerIsBetter ? bound <= margin + EPSILON : bound >= -margin - EPSILON);
  return { bound, shown };
}

function analyze(
  measure: Measure,
  tasks: readonly TaskValues[],
  alpha: number,
  limits: Limits,
): Omit<MeasureRow, 'moved'> {
  const { ratio, family } = DEFINITIONS[measure];
  const statistic = ratio ? logRatioOfTotals : meanDifference;
  const toChange = (x: number) => (ratio ? Math.exp(x) - 1 : x);
  const level = (side: 'baseline' | 'candidate') => mean(tasks.map((t) => mean(t[side])));

  let test: { pTwoSided: number; nullSd: number } | undefined;
  let method: MeasureRow['method'] = 'permutation';
  let pMin: number | null = null;
  let informative: number | null = null;
  if (measure === 'resolved') {
    informative = informativeTasks(tasks);
    try {
      const exact = exactBinaryTest(tasks);
      test = exact;
      method = 'exact';
      pMin = exact.pMin;
    } catch (error) {
      if (!(error instanceof RangeError && error.message.includes('too fine'))) throw error;
    }
  }
  test ??= permutationTest(tasks, statistic, `${measure}:test`);

  const raw = bootstrap(tasks, statistic, `${measure}:interval`, { level: 1 - alpha });
  const interval = raw === null ? null : ([toChange(raw[0]), toChange(raw[1])] as const);
  const observed = statistic(tasks);
  const detectable = smallestDetectableEffect(test.nullSd, alpha);
  const undetectable =
    detectable === 0 ||
    (measure === 'resolved' && ((pMin !== null && pMin > alpha) || detectable >= UNDETECTABLE));
  return {
    measure,
    baseline: level('baseline'),
    candidate: level('candidate'),
    statistic: observed,
    change: toChange(observed),
    interval,
    p: test.pTwoSided,
    method,
    noiseBand: noiseBand(tasks, statistic, `${measure}:noise`, { level: 1 - alpha }),
    detectable: undetectable ? null : detectable,
    pMin,
    informativeTasks: informative,
    ...limits,
    nonInferiority:
      family === 'quality' ? nonInferiority(measure, tasks, interval, limits.margin, alpha) : null,
  };
}

function setupInfo(name: string, counts: readonly number[]): SetupInfo {
  return { name, runsPerTask: { min: Math.min(...counts), max: Math.max(...counts) } };
}

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** Whether the gate passes for `verdict` when it fails from `failOn` on. */
export function gatePassed(verdict: Verdict, failOn: 'worse' | 'different'): boolean {
  return verdict === 'better' || (verdict === 'different' && failOn === 'worse');
}

/** The limits in force for `measure`, or undefined when `config` switches it off. */
function limitsOf(measure: Measure, config: Config): Limits | undefined {
  const entry: 'off' | { margin?: number; tolerance?: number } | undefined =
    config.measures?.[measure];
  if (entry === 'off') return undefined;
  const declared = typeof entry === 'object' ? entry : {};
  if (DEFINITIONS[measure].family === 'efficiency')
    return { margin: null, tolerance: declared.tolerance ?? null };
  const fallback = measure === 'resolved' ? DEFAULTS.margins.resolved : null;
  return { margin: declared.margin ?? fallback, tolerance: null };
}

/**
 * Compares the setups of `comparison` on every measure it has (less those
 * `config` switches off) and returns the verdict with its reasons. Pure and
 * deterministic: the same inputs always give the same result. Throws a
 * RangeError when `config` does not satisfy `configSchema`.
 */
export function compare(comparison: Comparison, config: Config): Result {
  const parsed = configSchema.safeParse(config);
  if (!parsed.success) {
    const problems = fieldProblems(parsed.error, config).map((p) => `${p.path}: ${p.what}`);
    throw new RangeError(`invalid configuration: ${problems.join('; ')}`);
  }
  const alpha = config.alpha ?? DEFAULTS.alpha;

  const analyses: Omit<MeasureRow, 'moved'>[] = [];
  for (const measure of comparison.measures) {
    const limits = limitsOf(measure, config);
    if (limits === undefined) continue;
    const { value } = DEFINITIONS[measure];
    const tasks = comparison.tasks.map((t): TaskValues => {
      const valuesOf = (runs: readonly Run[]) =>
        runs.map((run) => {
          const v = value(run);
          if (v === null) throw new Error(`a counted run of ${t.task} has no ${measure}`);
          return v;
        });
      return { baseline: valuesOf(t.baseline), candidate: valuesOf(t.candidate) };
    });
    analyses.push(analyze(measure, tasks, alpha, limits));
  }

  // Holm within each family, on the two-sided p-values.
  const rejected = new Map<Measure, boolean>();
  for (const family of ['quality', 'efficiency'] as const) {
    const members = analyses.filter((a) => DEFINITIONS[a.measure].family === family);
    holm(
      members.map((a) => a.p),
      alpha,
    ).forEach((r, i) => rejected.set(members[i]!.measure, r));
  }

  const rows: MeasureRow[] = analyses.map((row) => {
    const { lowerIsBetter } = DEFINITIONS[row.measure];
    const passes = rejected.get(row.measure) === true;
    const clear = row.noiseBand === null || Math.abs(row.statistic) > row.noiseBand;
    const direction = row.statistic > 0 === lowerIsBetter ? 'worse' : 'better';
    return { ...row, moved: passes && clear && row.statistic !== 0 ? direction : null };
  });

  const quality = rows.filter((r) => DEFINITIONS[r.measure].family === 'quality');
  const efficiency = rows.filter((r) => DEFINITIONS[r.measure].family === 'efficiency');
  const beyondTolerance = (row: MeasureRow) =>
    row.moved === 'worse' &&
    row.tolerance !== null &&
    row.interval !== null &&
    row.interval[0] > row.tolerance + EPSILON;

  const improved = efficiency.filter((r) => r.moved === 'better');
  const slowed = efficiency.filter((r) => r.moved === 'worse');
  const qualityBetter = quality.some((r) => r.moved === 'better');
  const worse = quality.some((r) => r.moved === 'worse') || efficiency.some(beyondTolerance);
  const throughEfficiency =
    quality.every((r) => r.nonInferiority?.shown === true) &&
    improved.length > 0 &&
    slowed.length === 0;
  const verdict: Verdict = worse
    ? 'worse'
    : qualityBetter || throughEfficiency
      ? 'better'
      : 'different';

  const interval = bootstrapText(alpha);
  const reasons: string[] = [];
  for (const row of rows) {
    const { measure, tolerance } = row;
    const shown = `${changeText(measure, row.change)} (p ${pText(row.p)}, ${interval} interval ${intervalText(measure, row.interval)})`;
    if (row.moved !== null) {
      let line = `${measure}: moved ${row.moved}, ${shown}`;
      if (row.moved === 'worse' && DEFINITIONS[measure].family === 'efficiency') {
        line +=
          tolerance === null
            ? '; no tolerance is declared, so this does not make the verdict worse'
            : beyondTolerance(row)
              ? `; the low end of its interval is above the tolerance of ${changeText(measure, tolerance)}, so the verdict is worse`
              : `; its interval is not above the tolerance of ${changeText(measure, tolerance)}, so this does not make the verdict worse`;
      }
      reasons.push(`${line}.`);
    } else if (rejected.get(measure) === true) {
      reasons.push(
        `${measure}: ${shown} passes the test but lies within the noise band of ${halfWidthText(measure, row.noiseBand)}, so it is not called a change.`,
      );
    } else if (row.p <= alpha) {
      reasons.push(
        `${measure}: p ${pText(row.p)} is below alpha ${alpha} alone but not after the Holm correction across the ${DEFINITIONS[measure].family} measures, so no change is called.`,
      );
    } else if (row.pMin !== null && row.pMin > alpha) {
      reasons.push(
        `${measure}: no change detected, and none could have been: ${row.informativeTasks === 0 ? 'no task' : `only ${count(row.informativeTasks ?? 0, 'task')}`} had differing outcomes, so the smallest p any result could reach is ${pText(row.pMin)}, above alpha ${alpha}.`,
      );
    } else {
      reasons.push(`${measure}: no change detected.`);
    }
  }
  if (improved.length > 0) {
    const names = improved.map((r) => r.measure).join(' and ');
    if (verdict === 'better' && !qualityBetter) {
      for (const row of quality) {
        reasons.push(
          `Better: ${names} moved better, and ${row.measure} is shown non-inferior: ${nonInferiorityText(row, interval)}.`,
        );
      }
    } else if (verdict !== 'better') {
      for (const row of quality.filter((r) => r.nonInferiority?.shown !== true)) {
        reasons.push(
          `Not better: ${names} moved better, but ${notNonInferiorText(row, interval)}.`,
        );
      }
      for (const row of slowed) {
        reasons.push(`Not better: ${names} moved better, but ${row.measure} moved worse.`);
      }
    }
  }

  const calibrated = rows.some((r) => r.noiseBand !== null);
  return {
    verdict,
    setups: {
      baseline: setupInfo(
        comparison.baseline.name,
        comparison.tasks.map((t) => t.baseline.length),
      ),
      candidate: setupInfo(
        comparison.candidate.name,
        comparison.tasks.map((t) => t.candidate.length),
      ),
    },
    tasks: comparison.tasks.length,
    alpha,
    calibrated,
    rows,
    reasons,
    warnings: calibrated
      ? []
      : [
          'Uncalibrated: the baseline has too few runs per task to measure run-to-run noise (at least two on every task are needed), so no change was checked against a noise band.',
        ],
  };
}

/** Why a quality measure that is shown non-inferior is: what its bound excludes, against the margin. */
function nonInferiorityText(row: MeasureRow, interval: string): string {
  const { measure } = row;
  const bound = row.nonInferiority?.bound ?? 0;
  const margin = row.margin ?? 0;
  if (measure === 'resolved') {
    if (bound >= 0) return `any drop is excluded (lower bound ${changeText(measure, bound)})`;
    const [drop, limit] = apart(measure, -bound, margin, { sign: false });
    return `a drop of more than ${drop} is excluded, within the margin of ${limit}`;
  }
  const lower = DEFINITIONS[measure].lowerIsBetter;
  const [end, limit] = apart(measure, bound, lower ? margin : -margin);
  return `the ${lower ? 'high' : 'low'} end of its ${interval} interval is ${end}, at or ${lower ? 'below' : 'above'} the margin of ${limit}`;
}

/** Why a quality measure is not shown non-inferior, with the configuration key that opens the route when it has no margin. */
function notNonInferiorText(row: MeasureRow, interval: string): string {
  const { measure, margin } = row;
  if (margin === null) {
    return `${measure} has no margin, so it cannot be shown non-inferior; set measures.${measure}.margin to allow a cost or time gain to make the verdict better`;
  }
  const bound = row.nonInferiority?.bound ?? null;
  const prefix = `${measure} is not shown non-inferior`;
  if (measure === 'resolved') {
    const [drop, limit] = apart(measure, -(bound ?? -1), margin, { sign: false });
    return `${prefix}: a drop of up to ${drop} cannot be excluded (margin ${limit})`;
  }
  if (bound === null) return `${prefix}: it has no interval (fewer than two tasks)`;
  const lower = DEFINITIONS[measure].lowerIsBetter;
  const [end, limit] = apart(measure, bound, lower ? margin : -margin);
  return `${prefix}: the ${lower ? 'high' : 'low'} end of its ${interval} interval is ${end}, ${lower ? 'above' : 'below'} the margin of ${limit}`;
}
