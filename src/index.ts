export { compare, gatePassed } from './compare.ts';
export { DEFAULTS, configSchema, loadConfig, type Config } from './config.ts';
export { ExitCode, VERSION } from './meta.ts';
export { readRuns, selectComparison } from './records/index.ts';
export type {
  Comparison,
  Measure,
  Problem,
  Run,
  RunStatus,
  SetupSummary,
  TaskRuns,
} from './records/index.ts';
export { render, type Format } from './report.ts';
export type { MeasureRow, Result, SetupInfo, Verdict } from './result.ts';
