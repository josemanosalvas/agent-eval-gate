import type { Measure } from './records/index.ts';
import type { MeasureRow, Result } from './result.ts';
import { round } from './stats/index.ts';

const isRatio = (measure: Measure) => measure === 'cost' || measure === 'time';

/** Magnitude from which numbers print in exponent notation instead of with fixed decimals. */
const LARGE = 1e9;

/** A number with `dp` decimals and a real minus sign; four significant digits and an exponent from 1e9 on. */
export function fixed(x: number, dp: number): string {
  const text = Math.abs(x) >= LARGE ? x.toExponential(3) : round(x, dp).toFixed(dp);
  return text.replace('-', '−');
}

/** Like `fixed`, with a plus sign on positive numbers. */
export function signed(x: number, dp: number): string {
  const text = fixed(x, dp);
  return round(x, dp) > 0 ? `+${text}` : text;
}

/** The confidence level of the intervals at `alpha`, as a percentage. */
export function confidenceText(alpha: number): string {
  return `${round((1 - alpha) * 100, 4)}%`;
}

/** The label of the bootstrap interval at `alpha`, such as `bootstrap 95%`. */
export function bootstrapText(alpha: number): string {
  return `bootstrap ${confidenceText(alpha)}`;
}

/** A p-value with three decimals, `<0.001` below that. */
export function pText(p: number): string {
  return p < 0.001 ? '<0.001' : p.toFixed(3);
}

/**
 * A change in the unit of its measure: points for resolved, percent for cost
 * and time, a plain difference otherwise. `sign: false` drops the plus sign,
 * `unit: false` the unit, and `extra` adds decimals.
 */
export function changeText(
  measure: Measure,
  change: number,
  { sign = true, unit = true, extra = 0 } = {},
): string {
  const percent = measure === 'resolved' || isRatio(measure);
  const value = percent ? change * 100 : change;
  const dp = (percent ? 1 : 3) + extra;
  const text = sign ? signed(value, dp) : fixed(value, dp);
  if (!unit) return text;
  return measure === 'resolved' ? `${text} pts` : isRatio(measure) ? `${text}%` : text;
}

/**
 * Two changes of one measure printed with the fewest extra decimals (up to
 * three) that tell them apart, so a bound never prints equal to the margin it
 * was compared with unless it is equal.
 */
export function apart(
  measure: Measure,
  a: number,
  b: number,
  options: { sign?: boolean } = {},
): [string, string] {
  let texts: [string, string] = ['', ''];
  for (let extra = 0; extra <= 3; extra++) {
    texts = [
      changeText(measure, a, { ...options, extra }),
      changeText(measure, b, { ...options, extra }),
    ];
    if (texts[0] !== texts[1]) break;
  }
  return texts;
}

/** An interval `[lo, hi]` of a change, in the unit of the change; a dash without one. */
export function intervalText(measure: Measure, interval: readonly [number, number] | null): string {
  if (interval === null) return '—';
  const [lo, hi] = interval.map((x) => changeText(measure, x, { unit: false }));
  return `[${lo}, ${hi}]`;
}

/** A half-width on the statistic's scale: `±x`, or `−a% / +b%` for the log scale of cost and time. */
export function halfWidthText(measure: Measure, x: number | null): string {
  if (x === null) return '—';
  if (isRatio(measure))
    return `−${fixed((1 - Math.exp(-x)) * 100, 1)}% / +${fixed((Math.exp(x) - 1) * 100, 1)}%`;
  return `±${changeText(measure, x, { sign: false })}`;
}

function levelText(measure: Measure, level: number, result: Result): string {
  if (measure === 'resolved') {
    const { baseline, candidate } = result.setups;
    const single = [baseline, candidate].every(({ runsPerTask: r }) => r.min === 1 && r.max === 1);
    return single
      ? `${Math.round(level * result.tasks)}/${result.tasks}`
      : `${fixed(level * 100, 1)}%`;
  }
  if (measure === 'cost') return `$${fixed(level, 3)}`;
  if (measure === 'time')
    return level < 120 ? `${fixed(level, 1)} s` : `${fixed(level / 60, 1)} min`;
  return fixed(level, 3);
}

/** The header and one row of cells per measure, as the text and Markdown tables print them. */
export function tableCells(result: Result): string[][] {
  const rows = result.rows.map((row: MeasureRow) => [
    row.measure,
    levelText(row.measure, row.baseline, result),
    levelText(row.measure, row.candidate, result),
    changeText(row.measure, row.change),
    intervalText(row.measure, row.interval),
    pText(row.p),
    halfWidthText(row.measure, row.noiseBand),
    halfWidthText(row.measure, row.detectable),
  ]);
  return [
    [
      'measure',
      'baseline',
      'candidate',
      'change',
      bootstrapText(result.alpha),
      'p',
      'noise band',
      'detectable',
    ],
    ...rows,
  ];
}
