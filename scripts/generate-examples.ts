import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { prng, seedFor } from '../src/stats/index.ts';

// Writes the synthetic example records under examples/, or with --check exits 1 when one differs.
// Every value comes from a labelled PRNG stream and from +, - and * only, rounded on output,
// so the files do not depend on the platform or the Node version.
const TASKS = 40;
const REPS = 3;

/** Shift of the resolve probability of the in-between tasks. */
const PLANTED_SHIFT = 0.35;

interface Setup {
  readonly name: string;
  readonly shift: number;
  readonly fingerprint: Readonly<Record<string, string>>;
}

const fingerprintOf = (thinking: string) => ({
  harness: 'example-harness@1.0.0',
  model: 'example-model',
  thinking,
});
const setups: readonly Setup[] = [
  { name: 'baseline', shift: 0, fingerprint: fingerprintOf('high') },
  { name: 'same', shift: 0, fingerprint: fingerprintOf('high') },
  { name: 'better', shift: PLANTED_SHIFT, fingerprint: fingerprintOf('xhigh') },
  { name: 'worse', shift: -PLANTED_SHIFT, fingerprint: fingerprintOf('low') },
];

const round = (x: number, digits: number) => Math.round(x * 10 ** digits) / 10 ** digits;

interface Task {
  readonly id: string;
  /** Probability that a run resolves the task. */
  readonly p: number;
  /** Whether `p` is in between, the only tasks a planted shift touches. */
  readonly between: boolean;
  readonly cost: number;
  readonly seconds: number;
}

/** The tasks, shared by every setup: nearly always, nearly never or sometimes resolved. */
function tasks(): Task[] {
  return Array.from({ length: TASKS }, (_, i) => {
    const id = `example__repo-${String(i + 1).padStart(2, '0')}`;
    const rnd = prng(seedFor(`examples/task/${id}`));
    const kind = rnd();
    const between = kind >= 0.55;
    const p = between ? 0.35 + 0.3 * rnd() : kind < 0.4 ? 0.92 + 0.07 * rnd() : 0.01 + 0.07 * rnd();
    const u = rnd();
    const v = rnd();
    return { id, p, between, cost: 0.15 + 2.5 * u * u, seconds: 40 + 800 * v * v };
  });
}

/** The records of one setup: one run per task and repeat, with noise on resolve, cost and time. */
function records({ name, shift, fingerprint }: Setup, all: readonly Task[]): string {
  const lines = all.flatMap((task) => {
    const rnd = prng(seedFor(`examples/run/${name}/${task.id}`));
    const p = task.between ? task.p + shift : task.p;
    return Array.from({ length: REPS }, (_, i) =>
      JSON.stringify({
        setup: name,
        task: task.id,
        rep: i + 1,
        status: 'ok',
        resolved: rnd() < p,
        cost_usd: round(task.cost * (0.75 + 0.5 * rnd()), 4),
        wall_clock_s: round(task.seconds * (0.75 + 0.5 * rnd()), 1),
        fingerprint,
      }),
    );
  });
  return `${lines.join('\n')}\n`;
}

const check = process.argv.includes('--check');
const dir = new URL('../examples/', import.meta.url);
const all = tasks();
let drifted = false;

for (const setup of setups) {
  const file = `${setup.name}.jsonl`;
  const content = records(setup, all);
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
      process.stderr.write(`examples/${file} is out of date; run npm run examples\n`);
    }
  } else {
    mkdirSync(fileURLToPath(dir), { recursive: true });
    writeFileSync(path, content);
  }
}
if (drifted) process.exitCode = 1;
