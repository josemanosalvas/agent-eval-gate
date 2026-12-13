import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { configSchema } from '../src/config.ts';
import { runSchema } from '../src/records/run-schema.ts';

// Writes the JSON Schema files under schema/, or with --check exits 1 when one differs.
const schemas: readonly { file: string; schema: z.ZodType }[] = [
  { file: 'run.schema.json', schema: runSchema },
  { file: 'config.schema.json', schema: configSchema },
];
const check = process.argv.includes('--check');
const dir = new URL('../schema/', import.meta.url);
let drifted = false;

for (const { file, schema } of schemas) {
  const content = `${JSON.stringify(z.toJSONSchema(schema, { io: 'input' }), null, 2)}\n`;
  const path = fileURLToPath(new URL(file, dir));
  if (check) {
    let current: string | null = null;
    try {
      current = readFileSync(path, 'utf8');
    } catch {
      // A missing file counts as a difference.
    }
    if (current !== content) {
      drifted = true;
      process.stderr.write(`schema/${file} is out of date; run npm run schema\n`);
    }
  } else {
    mkdirSync(fileURLToPath(dir), { recursive: true });
    writeFileSync(path, content);
  }
}
if (drifted) process.exitCode = 1;
