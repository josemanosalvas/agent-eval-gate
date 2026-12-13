import type { Measure } from './records/index.ts';
import type { MeasureRow, Result } from './result.ts';
import { round } from './stats/index.ts';

const isRatio = (measure: Measure) => measure === 'cost' || measure === 'time';

/** A number with `dp` decimals and a real minus sign. */
export function fixed(x: number, dp: number): string {
  return round(x, dp).toFixed(dp).replace('-', '−');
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

/** A p-value with three decimals, `<0.001` below that. */
export function pText(p: number): string {
  return p < 0.001 ? '<0.001' : p.toFixed(3);
}

/** A change in the unit of its measure: points, percent, or a plain difference. */
export function changeText(measure: Measure, change: number): string {
  if (measure === 'resolved') return `${signed(change * 100, 1)} pts`;
  return isRatio(measure) ? `${signed(change * 100, 1)}%` : signed(change, 3);
}

/** An interval `[lo, hi]` of a change, in the unit of the change; a dash without one. */
export function intervalText(measure: Measure, interval: readonly [number, number] | null): string {
  if (interval === null) return '—';
  const [lo, hi] = interval.map((x) =>
    measure === 'resolved' || isRatio(measure) ? signed(x * 100, 1) : signed(x, 3),
  );
  return `[${lo}, ${hi}]`;
}

/** A half-width on the statistic's scale: `±x`, or `−a% / +b%` for the log scale of cost and time. */
export function halfWidthText(measure: Measure, x: number | null): string {
  if (x === null) return '—';
  if (measure === 'resolved') return `±${fixed(x * 100, 1)} pts`;
  if (isRatio(measure))
    return `−${fixed((1 - Math.exp(-x)) * 100, 1)}% / +${fixed((Math.exp(x) - 1) * 100, 1)}%`;
  return `±${fixed(x, 3)}`;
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
      `${confidenceText(result.alpha)} interval`,
      'p',
      'noise band',
      'detectable',
    ],
    ...rows,
  ];
}
