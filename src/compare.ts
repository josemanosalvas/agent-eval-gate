import { DEFAULTS, type Config } from './config.ts';
import { changeText, confidenceText, halfWidthText, intervalText, pText } from './format.ts';
import type { Comparison, Measure, Run } from './records/index.ts';
import type { MeasureRow, Result, SetupInfo, Verdict } from './result.ts';
import {
  bootstrap,
  exactBinaryTest,
  holm,
  logRatioOfTotals,
  mean,
  meanDifference,
  noiseBand,
  permutationTest,
  smallestDetectableEffect,
  sum,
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

interface Analysis {
  readonly row: Omit<MeasureRow, 'moved'>;
  /** The measure's margin or tolerance, in the unit of its change; null when none applies. */
  readonly limit: number | null;
}

function analyze(
  measure: Measure,
  tasks: readonly TaskValues[],
  alpha: number,
  limit: number | null,
): Analysis {
  const { ratio } = DEFINITIONS[measure];
  const statistic = ratio ? logRatioOfTotals : meanDifference;
  const toChange = (x: number) => (ratio ? Math.exp(x) - 1 : x);
  const level = (side: 'baseline' | 'candidate') => mean(tasks.map((t) => mean(t[side])));

  let test: { pTwoSided: number; nullSd: number } | undefined;
  let method: MeasureRow['method'] = 'permutation';
  let pMin: number | null = null;
  let informativeTasks: number | null = null;
  if (measure === 'resolved') {
    try {
      const exact = exactBinaryTest(tasks);
      test = exact;
      method = 'exact';
      pMin = exact.pMin;
      informativeTasks = exact.informativeTasks;
    } catch (error) {
      if (!(error instanceof RangeError && error.message.includes('too fine'))) throw error;
      informativeTasks = tasks.filter((t) => {
        const successes = sum(t.baseline) + sum(t.candidate);
        return successes > 0 && successes < t.baseline.length + t.candidate.length;
      }).length;
    }
  }
  test ??= permutationTest(tasks, statistic, `${measure}:test`);

  const interval = bootstrap(tasks, statistic, `${measure}:interval`, { level: 1 - alpha });
  const band = noiseBand(tasks, statistic, `${measure}:noise`, { level: 1 - alpha });
  const observed = statistic(tasks);
  return {
    limit,
    row: {
      measure,
      baseline: level('baseline'),
      candidate: level('candidate'),
      statistic: observed,
      change: toChange(observed),
      interval: interval === null ? null : [toChange(interval[0]), toChange(interval[1])],
      p: test.pTwoSided,
      method,
      noiseBand: band?.band ?? null,
      detectable: smallestDetectableEffect(test.nullSd, alpha),
      pMin,
      informativeTasks,
    },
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

/**
 * Compares the setups of `comparison` on every measure it has (less those
 * `config` switches off) and returns the verdict with its reasons. Pure and
 * deterministic: the same inputs always give the same result.
 */
export function compare(comparison: Comparison, config: Config): Result {
  const alpha = config.alpha ?? DEFAULTS.alpha;
  const limitOf = (measure: Measure): number | null | undefined => {
    const entry: 'off' | { margin?: number; tolerance?: number } | undefined =
      config.measures?.[measure];
    if (entry === 'off') return undefined;
    if (measure === 'cost' || measure === 'time')
      return typeof entry === 'object' ? (entry.tolerance ?? null) : null;
    const defaults = DEFAULTS.margins;
    return (typeof entry === 'object' ? entry.margin : undefined) ?? defaults[measure];
  };

  const analyses: Analysis[] = [];
  for (const measure of comparison.measures) {
    const limit = limitOf(measure);
    if (limit === undefined) continue;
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
    analyses.push(analyze(measure, tasks, alpha, limit));
  }

  // Holm within each family, on the two-sided p-values.
  const rejected = new Map<Measure, boolean>();
  for (const family of ['quality', 'efficiency'] as const) {
    const members = analyses.filter((a) => DEFINITIONS[a.row.measure].family === family);
    holm(
      members.map((a) => a.row.p),
      alpha,
    ).forEach((r, i) => rejected.set(members[i]!.row.measure, r));
  }

  const rows: MeasureRow[] = analyses.map(({ row }) => {
    const { lowerIsBetter } = DEFINITIONS[row.measure];
    const passes = rejected.get(row.measure) === true;
    const clear = row.noiseBand === null || Math.abs(row.statistic) > row.noiseBand;
    const direction = row.statistic > 0 === lowerIsBetter ? 'worse' : 'better';
    return { ...row, moved: passes && clear && row.statistic !== 0 ? direction : null };
  });

  const limits = new Map(analyses.map((a) => [a.row.measure, a.limit]));
  const quality = rows.filter((r) => DEFINITIONS[r.measure].family === 'quality');
  const efficiency = rows.filter((r) => DEFINITIONS[r.measure].family === 'efficiency');

  /** The end of the interval that would show harm, or null without an interval. */
  const harmfulEnd = (row: MeasureRow) =>
    row.interval === null
      ? null
      : DEFINITIONS[row.measure].lowerIsBetter
        ? row.interval[1]
        : row.interval[0];
  const nonInferior = (row: MeasureRow) => {
    const end = harmfulEnd(row);
    const margin = limits.get(row.measure) ?? 0;
    if (end === null) return false;
    return DEFINITIONS[row.measure].lowerIsBetter
      ? end <= margin + EPSILON
      : end >= -margin - EPSILON;
  };
  const beyondTolerance = (row: MeasureRow) => {
    const tolerance = limits.get(row.measure);
    return (
      row.moved === 'worse' &&
      typeof tolerance === 'number' &&
      row.interval !== null &&
      row.interval[0] > tolerance + EPSILON
    );
  };

  const improved = efficiency.filter((r) => r.moved === 'better');
  const slowed = efficiency.filter((r) => r.moved === 'worse');
  const worse = quality.some((r) => r.moved === 'worse') || efficiency.some(beyondTolerance);
  const better =
    !worse &&
    (quality.some((r) => r.moved === 'better') ||
      (quality.every(nonInferior) && improved.length > 0 && slowed.length === 0));
  const verdict: Verdict = worse ? 'worse' : better ? 'better' : 'different';

  const reasons: string[] = [];
  for (const row of rows) {
    const { measure } = row;
    const shown = `${changeText(measure, row.change)} (p ${pText(row.p)}, ${confidenceText(alpha)} interval ${intervalText(measure, row.interval)})`;
    const tolerance = limits.get(measure);
    if (row.moved !== null) {
      let line = `${measure}: moved ${row.moved}, ${shown}`;
      if (row.moved === 'worse' && DEFINITIONS[measure].family === 'efficiency') {
        line +=
          typeof tolerance !== 'number'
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
  if (improved.length > 0 && verdict !== 'better') {
    const names = improved.map((r) => r.measure).join(' and ');
    for (const row of quality.filter((r) => !nonInferior(r))) {
      const { measure } = row;
      const margin = limits.get(measure) ?? 0;
      const lower = DEFINITIONS[measure].lowerIsBetter;
      const end = harmfulEnd(row);
      const why =
        end === null
          ? 'it has no interval (fewer than two tasks)'
          : `the ${lower ? 'high' : 'low'} end of its interval is ${changeText(measure, end)}, ${lower ? 'above' : 'below'} the margin of ${changeText(measure, lower ? margin : -margin)}`;
      reasons.push(
        `Not better: ${names} moved better, but ${measure} is not shown non-inferior: ${why}.`,
      );
    }
    for (const row of slowed) {
      reasons.push(`Not better: ${names} moved better, but ${row.measure} moved worse.`);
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
