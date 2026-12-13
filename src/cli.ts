#!/usr/bin/env node
import { USAGE, parseCommandLine } from './args.ts';
import { ExitCode, VERSION } from './index.ts';

const command = parseCommandLine(process.argv.slice(2));

switch (command.kind) {
  case 'help':
    process.stdout.write(USAGE);
    process.exitCode = ExitCode.Passed;
    break;
  case 'version':
    process.stdout.write(`${VERSION}\n`);
    process.exitCode = ExitCode.Passed;
    break;
  case 'error':
    process.stderr.write(`agent-eval-gate: ${command.message}\n\n${USAGE}`);
    process.exitCode = ExitCode.Usage;
    break;
}
