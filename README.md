# agent-eval-gate

Compares two coding-agent setups run on the same tasks and prints one verdict: better, worse, or only different. A change counts only when it is larger than the difference between repeat runs of the baseline itself.

A setup is anything shipped with a coding agent: harness, model, thinking level, skills, prompts, rules, hooks. The tool reads JSONL run records and gates CI by exit code; it runs no agent and owns no tasks.

## Install

Node.js 22.19 or later. The tool is not on npm. Build it from a clone:

```sh
git clone https://github.com/josemanosalvas/agent-eval-gate
cd agent-eval-gate
npm ci && npm run build
node dist/cli.js --help
```

## Example

`examples/` holds synthetic records: 40 tasks, 3 repeats per setup, and a planted drop in resolve rate in `worse`.

```sh
node dist/cli.js examples/baseline.jsonl examples/worse.jsonl --baseline baseline --candidate worse
```

```text
worse   candidate worse vs baseline baseline · 40 tasks · runs per task 3 vs 3

measure    baseline   candidate   change      bootstrap 95%   p        noise band      detectable
resolved   54.2%      36.7%       −17.5 pts   [−27.5, −8.3]   <0.001   ±8.7 pts        ±12.1 pts
cost       $1.022     $1.031      +0.9%       [−3.4, +5.1]    0.699    −4.6% / +4.8%   −6.5% / +7.0%
time       4.5 min    4.5 min     −0.3%       [−4.3, +4.2]    0.903    −4.5% / +4.8%   −6.5% / +7.0%

resolved: moved worse, −17.5 pts (p <0.001, bootstrap 95% interval [−27.5, −8.3]).
cost: no change detected.
time: no change detected.
```

The exit code is 1. The A/A pair (`examples/same.jsonl`, `--candidate same`) returns only different with exit code 0. The planted-better pair (`examples/better.jsonl`, `--candidate better`) returns better, resolved +12.5 pts (p 0.011), with exit code 0.

## Real records

[orchestrator-bench](https://github.com/josemanosalvas/orchestrator-bench) publishes its runs on HARD-51, 51 tasks of SWE-bench Pro, with three repeats per setup. The baseline `base-pi` is the planner alone (claude-opus-5-5 at high); the candidate `ext-pi` is the planner with an executor (claude-opus-5-5 at high → claude-sonnet-5-5 at medium).

```sh
npm run examples:hard51
node dist/cli.js examples/hard51.jsonl --baseline base-pi --candidate ext-pi
```

```text
only different   candidate ext-pi vs baseline base-pi · 51 tasks · runs per task 2–3 vs 1–3

measure    baseline   candidate   change     bootstrap 95%   p        noise band   detectable
resolved   96.7%      98.0%       +1.3 pts   [−2.0, +4.6]    0.703    —            ±4.8 pts
cost       $0.657     $0.693      +5.6%      [−1.6, +13.2]   0.028    —            −6.8% / +7.3%
time       7.2 min    5.6 min     −22.0%     [−33.9, −7.0]   <0.001   —            −18.4% / +22.5%

resolved: no change detected.
cost: moved worse, +5.6% (p 0.028, bootstrap 95% interval [−1.6, +13.2]); no tolerance is declared, so this does not make the verdict worse.
time: moved better, −22.0% (p <0.001, bootstrap 95% interval [−33.9, −7.0]).
Not better: time moved better, but resolved is not shown non-inferior: a drop of up to 9.2 pts cannot be excluded (margin 5.0 pts).
Not better: time moved better, but cost moved worse.

warnings
- Uncalibrated: the baseline has too few runs per task to measure run-to-run noise (at least two on every task are needed), so no change was checked against a noise band.
- setup "base-pi": 3 void runs and 0 infra_error runs are not counted
- setup "ext-pi": 1 void run and 0 infra_error runs are not counted
```

The exit code is 0. The pair is only different: it took 22% less time and cost 5.6% more, and no change in resolve rate was detected. It is not better, because cost moved worse and 51 tasks cannot exclude a drop in resolve rate beyond the 5-point margin. The report is uncalibrated because one baseline task has a single counted run; its other two are void.

`npm run examples:hard51` downloads the benchmark's `records/swebench-pro/results.jsonl` at commit [`ffb17dc`](https://github.com/josemanosalvas/orchestrator-bench/blob/ffb17dcf6682e1e27908eed8218706a3dba0c9c0/records/swebench-pro/results.jsonl), checks its SHA-256 and writes the rows with `"hard51": true` to `examples/hard51.jsonl`. That file is not committed. The comparison uses the default settings.

The whole file is refused: both setups also ran once on three pilot tasks outside HARD-51. The benchmark's [selection rules](https://github.com/josemanosalvas/orchestrator-bench/blob/ffb17dcf6682e1e27908eed8218706a3dba0c9c0/records/SELECTION.md) leave those tasks out too.

The counted runs are those of the [leaderboard](https://github.com/josemanosalvas/orchestrator-bench/blob/ffb17dcf6682e1e27908eed8218706a3dba0c9c0/docs/leaderboard.md): 145 of 150 resolved for the planner alone and 149 of 152 for the pair. The leaderboard's mean cost per run ($0.659 and $0.694) weights every run equally. The report averages within each task first, and three tasks have void runs.

## Verdict

A measure **moved** when its two-sided test passes at alpha (0.05) after the Holm correction, and its change lies outside the **noise band**: how far apart random halves of the baseline's own repeats land, at the 1 − alpha quantile, rescaled to the comparison's run counts. The correction is applied to the quality measures and to cost and time separately.

| verdict        | when                                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| worse          | a quality measure (resolved, tests_broken, quality) moved worse; or cost or time moved worse and its whole bootstrap interval lies above its tolerance |
| better         | not worse, and a quality measure moved better; or cost or time moved better, neither moved worse, and every quality measure is shown **non-inferior**  |
| only different | anything else                                                                                                                                          |

**Non-inferior** means a drop larger than the measure's margin is excluded. For resolved, by a lower confidence bound on the mean per-task difference that holds for any number of tasks. The bound is demanding: at alpha 0.05 a 5-point margin needs 104 tasks when every task gives identical results in both setups, and several hundred to a few thousand with ordinary run-to-run variation. For tests_broken and quality, by the bootstrap interval, and only when a margin is declared.

Three terms appear in a report:

- **uncalibrated**: some baseline task has fewer than two counted runs. There is no noise band, and changes are called on the tests alone.
- **none could have been**: so few tasks had differing resolve outcomes that the smallest p the exact test can give is above alpha.
- **detectable**: the smallest change the test finds with 80% power, before the Holm correction and without the noise band. It is a dash when that change is 0. For resolved it is also a dash when no result could pass the test, or when the change would be 100 points or more.

The method and its limits are in [docs/method.md](docs/method.md).

## Records

One JSON object per line, in one file or several; the optional field `schema` is `"agent-eval-gate/run@1"`. Unknown fields are errors. An optional measure is compared when every counted run of both setups has it. JSON Schema: [schema/run.schema.json](schema/run.schema.json).

| field          | required              | value                                                                         |
| -------------- | --------------------- | ----------------------------------------------------------------------------- |
| `setup`        | yes                   | setup name                                                                    |
| `task`         | yes                   | task id; the same id pairs the runs of both setups                            |
| `rep`          | yes                   | repeat number, from 1                                                         |
| `status`       | no, default `ok`      | `ok` counts; `void`: the run broke a rule; `infra_error`: the agent never ran |
| `resolved`     | when `status` is `ok` | boolean                                                                       |
| `cost_usd`     | no                    | number; above 0 on counted runs when cost is compared                         |
| `wall_clock_s` | no                    | number > 0                                                                    |
| `tests_broken` | no                    | integer ≥ 0, lower is better                                                  |
| `quality`      | no                    | number, higher is better                                                      |
| `fingerprint`  | no                    | object of strings, numbers or booleans: what was shipped                      |

Rows with `"schema": "plan-execute-evals/sbp-result@1"` are read directly. This is the [record format of orchestrator-bench](https://github.com/josemanosalvas/orchestrator-bench/blob/ffb17dcf6682e1e27908eed8218706a3dba0c9c0/records/README.md#schemas-and-fields). The rows become run records like this:

- `arm` is the setup.
- A session graded more than once counts once, by its latest `graded_at`.
- A session with no output tokens, no cost and an empty patch is an `infra_error`.
- When a run has several sessions, the earliest by `started_at` that is not an `infra_error` counts.
- The fingerprint is built from the versions, models, thinking levels and prompt hashes in the row. A run that never reached a phase takes the thinking level the other runs of its arm show for it.

Refused with exit code 2:

- several runs of one task and repeat;
- selective reruns: extra repeats only on tasks unresolved at their lowest repeat;
- unbalanced repeats: tasks with different repeats (the error names the `--reps` every task has, when there is one);
- task sets that differ between the setups, or a task without a counted run;
- a measure present on only some counted runs, or cost or time that is not above 0 on a counted run (`"cost": "off"` in the configuration compares without it);
- counted runs of one setup with different fingerprints, unless allowed.

## Options

| option                          | meaning                                              | default                                                     |
| ------------------------------- | ---------------------------------------------------- | ----------------------------------------------------------- |
| `--baseline <setup>`            | setup to compare against                             | required                                                    |
| `--candidate <setup>`           | setup under test                                     | required                                                    |
| `--reps <list>`                 | repeats to include, e.g. `1,2,3`                     | all                                                         |
| `--config <file>`               | configuration file                                   | `agent-eval-gate.json` in the working directory, if present |
| `--format text\|json\|markdown` | output format                                        | `text`                                                      |
| `--fail-on worse\|different`    | verdict that fails the gate                          | `worse`                                                     |
| `--allow-mixed-fingerprints`    | accept runs of one setup with differing fingerprints | off                                                         |

The config file, with every default, a margin on quality and a tolerance on cost (JSON Schema in [schema/config.schema.json](schema/config.schema.json)):

```json
{
  "alpha": 0.05,
  "failOn": "worse",
  "allowMixedFingerprints": false,
  "measures": {
    "resolved": { "margin": 0.05 },
    "quality": { "margin": 0.02 },
    "cost": { "tolerance": 0.1 }
  }
}
```

`alpha` is from 0.001 to 0.2. A **margin** is how far a quality measure may fall and still count as non-inferior: for resolved a fraction of tasks below 1 (0.05 is 5 points), for tests_broken in tests, for quality in score. tests_broken and quality have no default margin; without one, a cost or time gain cannot make the verdict better. A **tolerance** is a relative increase of cost or time; there is none by default. Every measure but `resolved` can be set to `"off"`. Command-line flags override the file.

Formats:

- `text`: coloured on a terminal unless `NO_COLOR` is set.
- `markdown`: for a CI job summary.
- `json`: `schemaVersion`, `verdict` (`better`, `worse` or `different`), `passed` and every number in the report. Each measure carries the margin or tolerance in force. Quality measures also carry the non-inferiority bound and whether it was shown.

Exit codes:

- 0: the gate passes.
- 1: the verdict is worse, or only different with `--fail-on different`.
- 2: invalid usage, input or configuration, or an internal error. The errors go to stderr.

## CI

```sh
node dist/cli.js examples/baseline.jsonl examples/same.jsonl --baseline baseline --candidate same \
  --format markdown >> "$GITHUB_STEP_SUMMARY"
```

With your records in place of the examples, the report lands in the job summary and exit code 1 fails the step.

## Related tools

NVIDIA NeMo Evaluator's [`nel compare`](https://docs.nvidia.com/nemo/evaluator/tutorials/compare) runs paired tests on repeat-averaged results against a declared maximum drop, and [`evalnoise`](https://github.com/harshnsawant-source/evalnoise) measures a noise floor from a separate A/A run. Threshold-based gates ([promptfoo](https://github.com/promptfoo/promptfoo), [DeepEval](https://github.com/confident-ai/deepeval), [Langfuse](https://github.com/langfuse/langfuse)'s CI gate) compare a score with a fixed number. agent-eval-gate takes its noise band from the baseline's own repeats and ranks quality above cost and time in one verdict for a whole agent setup. The three-way verdict follows [criterion.rs](https://github.com/bheisler/criterion.rs) and Go's [benchstat](https://pkg.go.dev/golang.org/x/perf/cmd/benchstat); taking the threshold from measured noise follows [rustc-perf](https://github.com/rust-lang/rustc-perf).

## Development

`npm run check` runs lint, format check, type check, tests, build, and the schema and example checks. The tests run both examples above and compare each report with this file; the first run downloads the real records (7 MB). Licence: [MIT](LICENSE).
