import { z } from 'zod';

/** The value of `schema` that names the neutral run record. */
export const RUN_SCHEMA = 'agent-eval-gate/run@1';

const fingerprintValue = z.union([z.string(), z.number(), z.boolean()], {
  error: 'must be a string, number or boolean',
});

/** The neutral run record: one JSON object per line. Unknown keys are errors. */
export const runSchema = z
  .strictObject({
    schema: z.literal(RUN_SCHEMA).nullish(),
    setup: z.string().min(1).describe('Name of the setup that made the run.'),
    task: z.string().min(1).describe('Task id; the same id in both setups pairs the runs.'),
    rep: z.int().min(1).describe('Repeat number, from 1.'),
    status: z
      .enum(['ok', 'void', 'infra_error'])
      .default('ok')
      .describe(
        'Only ok runs count. void: the run broke a rule. infra_error: the agent never ran.',
      ),
    resolved: z.boolean().nullish().describe('Required when status is ok.'),
    cost_usd: z.number().min(0).nullish(),
    wall_clock_s: z.number().gt(0).nullish(),
    tests_broken: z.int().min(0).nullish(),
    quality: z.number().nullish(),
    fingerprint: z
      .record(z.string(), fingerprintValue)
      .nullish()
      .describe('What was shipped: harness, model, thinking level, prompt hashes…'),
  })
  .refine((run) => run.status !== 'ok' || typeof run.resolved === 'boolean', {
    path: ['resolved'],
    message: 'required when status is ok',
  })
  .meta({ title: 'agent-eval-gate run record' });
