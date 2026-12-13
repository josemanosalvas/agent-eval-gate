import { styleText } from 'node:util';
import { DEFAULTS } from './config.ts';
import { gatePassed } from './compare.ts';
import { tableCells } from './format.ts';
import type { Result, SetupInfo, Verdict } from './result.ts';

/** The report formats of the command line. */
export type Format = 'text' | 'json' | 'markdown';

const LABELS: Readonly<Record<Verdict, string>> = {
  better: 'better',
  worse: 'worse',
  different: 'only different',
};
const COLORS = { better: 'green', worse: 'red', different: 'yellow' } as const;

const runsText = ({ runsPerTask: { min, max } }: SetupInfo) =>
  min === max ? `${min}` : `${min}–${max}`;

function summary(result: Result, mark: (text: string) => string): string {
  const { baseline, candidate } = result.setups;
  const tasks = `${result.tasks} task${result.tasks === 1 ? '' : 's'}`;
  return `candidate ${mark(candidate.name)} vs baseline ${mark(baseline.name)} · ${tasks} · runs per task ${runsText(candidate)} vs ${runsText(baseline)}`;
}

/** The plain-text report: verdict, setups, a table, the reasons and the warnings. */
export function renderText(result: Result): string {
  const cells = tableCells(result);
  const widths = (cells[0] ?? []).map((_, i) =>
    Math.max(...cells.map((row) => row[i]?.length ?? 0)),
  );
  const table = cells.map((row) =>
    row
      .map((cell, i) => cell.padEnd(widths[i] ?? 0))
      .join('   ')
      .trimEnd(),
  );
  const verdict = styleText(COLORS[result.verdict], LABELS[result.verdict]);
  const blocks = [
    [`${verdict}   ${summary(result, (name) => name)}`],
    table,
    [...result.reasons],
    ...(result.warnings.length > 0 ? [['warnings', ...result.warnings.map((w) => `- ${w}`)]] : []),
  ];
  return `${blocks.map((lines) => lines.join('\n')).join('\n\n')}\n`;
}

/** The Markdown report, for a job summary: heading, table and bullet lists. */
export function renderMarkdown(result: Result): string {
  const [header = [], ...rows] = tableCells(result);
  const line = (row: readonly string[]) => `| ${row.join(' | ')} |`;
  const bullets = (items: readonly string[]) => items.map((item) => `- ${item}`).join('\n');
  const blocks = [
    `## agent-eval-gate: ${LABELS[result.verdict]}`,
    summary(result, (name) => `\`${name}\``),
    [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n'),
    bullets(result.reasons),
    ...(result.warnings.length > 0 ? [`### Warnings\n\n${bullets(result.warnings)}`] : []),
  ];
  return `${blocks.join('\n\n')}\n`;
}

/** The JSON report: `schemaVersion`, `verdict` and `passed`, then the rest of the result. */
export function renderJson(result: Result, passed: boolean): string {
  const { verdict, ...rest } = result;
  return `${JSON.stringify({ schemaVersion: 1, verdict, passed, ...rest }, null, 2)}\n`;
}

/** Renders `result` in `format`; `failOn` decides the `passed` flag of the JSON report. */
export function render(
  result: Result,
  format: Format,
  failOn: 'worse' | 'different' = DEFAULTS.failOn,
): string {
  if (format === 'json') return renderJson(result, gatePassed(result.verdict, failOn));
  return format === 'markdown' ? renderMarkdown(result) : renderText(result);
}
