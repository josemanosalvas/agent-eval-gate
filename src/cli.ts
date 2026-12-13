#!/usr/bin/env node
import { run } from './run.ts';

process.exitCode = run(
  process.argv.slice(2),
  process.cwd(),
  (text) => process.stdout.write(text),
  (text) => process.stderr.write(text),
);
