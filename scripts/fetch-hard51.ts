import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// Downloads the SWE-bench Pro records that orchestrator-bench publishes, at one commit, and
// writes the rows of its HARD-51 task set to examples/hard51.jsonl. That file is not committed.
// The download and the written file are each checked against a SHA-256, so the example reads
// the same bytes everywhere, and nothing is downloaded when the file is already in place.
const COMMIT = 'ffb17dcf6682e1e27908eed8218706a3dba0c9c0';
const SOURCE = `https://raw.githubusercontent.com/josemanosalvas/orchestrator-bench/${COMMIT}/records/swebench-pro/results.jsonl`;
const SOURCE_SHA256 = '1a91eea0cff5b6bb35ae4eced0eb001597ea9f5f9f3409c502fce93df3c3e1b5';
const HARD51_SHA256 = 'cd2ef492883ea1fdf96e2ea48c939e640093b92152f565e8de52012fdfe642a2';

const TARGET = new URL('../examples/hard51.jsonl', import.meta.url);

const sha256 = (content: string | Uint8Array) => createHash('sha256').update(content).digest('hex');

function inPlace(): boolean {
  try {
    return sha256(readFileSync(TARGET)) === HARD51_SHA256;
  } catch {
    return false;
  }
}

/** The path of examples/hard51.jsonl, downloaded first unless it is already in place. */
export async function fetchHard51(): Promise<string> {
  const path = fileURLToPath(TARGET);
  if (inPlace()) return path;

  let source: Uint8Array;
  try {
    const response = await fetch(SOURCE, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    source = new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`cannot download ${SOURCE} (${reason}); the example needs it once`, {
      cause: error,
    });
  }
  if (sha256(source) !== SOURCE_SHA256) {
    throw new Error(`${SOURCE} does not have the expected SHA-256 ${SOURCE_SHA256}`);
  }

  // The file also holds pilot runs on tasks outside HARD-51; the benchmark flags each row.
  const rows = new TextDecoder()
    .decode(source)
    .split('\n')
    .filter((line) => line.trim() && JSON.parse(line).hard51 === true);
  const content = `${rows.join('\n')}\n`;
  if (sha256(content) !== HARD51_SHA256) {
    throw new Error(`the HARD-51 rows do not have the expected SHA-256 ${HARD51_SHA256}`);
  }
  mkdirSync(new URL('./', TARGET), { recursive: true });
  writeFileSync(TARGET, content);
  return path;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await fetchHard51();
    process.stdout.write(`examples/hard51.jsonl holds the HARD-51 rows of ${COMMIT.slice(0, 7)}\n`);
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
