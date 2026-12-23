# Method

Tasks $i = 1, \dots, n$. For one measure, task $i$ has baseline values $b_{i1}, \dots, b_{ik^b_i}$ and candidate values $c_{i1}, \dots, c_{ik^c_i}$ from counted runs; $\bar b_i$ and $\bar c_i$ are their means. The significance level $\alpha$ is 0.05 unless configured, from 0.001 to 0.2.

## Null hypothesis

Within each task, the candidate's runs are exchangeable with the baseline's. This is what holds if the candidate's runs are more repeats of the baseline: the labels then carry no information, and every relabeling of a task's runs that keeps both run counts is as likely as the observed one. Relabeling happens within tasks only, so differences in task difficulty do not enter the null distribution. All inference is conditional on the task set.

## Per measure

**Statistic.** Repeats are averaged within each task; the setups are paired by task (Miller 2024).

| measure                         | statistic                                                   | change shown |
| ------------------------------- | ----------------------------------------------------------- | ------------ |
| resolved, tests_broken, quality | $D = \frac1n \sum_i (\bar c_i - \bar b_i)$                  | $D$          |
| cost, time                      | $L = \log \left( \sum_i \bar c_i / \sum_i \bar b_i \right)$ | $e^L - 1$    |

**Test.** Two-sided: $p = \min(1,\ 2 \min(p_\le, p_\ge))$.

- resolved: exact stratified conditional test. Given task $i$'s margins ($k^b_i$, $k^c_i$ and $s_i$ successes in all), the candidate's success count is hypergeometric, and $D$ is linear in it, so the exact null distribution of $D$ is the convolution of the per-task distributions on an integer lattice. It is the exact test of a 2×2×K table with $D$ as statistic, and exact McNemar with one run per side. If the run counts make the lattice wider than $2^{23}$ points, the Monte Carlo test below is used instead.
- the other measures: Monte Carlo relabeling. Each of $`B = 10\,000`$ draws relabels the runs within every task at random, keeping both run counts, and recomputes the statistic; $`p_\le = (1 + \#\{\text{draws} \le \text{observed}\}) / (B + 1)`$, and $p_\ge$ likewise, so no p is 0 (Phipson & Smyth 2010). Draws within $10^{-9}$ times the largest absolute value among the observed statistic and the draws count as equal to the observed value.

**Bootstrap interval.** Percentile bootstrap over tasks: $`10\,000`$ resamples of the $n$ tasks with replacement, each task keeping its runs; the central $1 - \alpha$ interval of the statistic from order statistics, shown on the change scale. None with fewer than two tasks.

**Noise band.** Runs of one setup on one task vary (Bjarnason, Silva & Monperrus 2026); the band measures that variation on the baseline. With $h = \lfloor \min_i k^b_i / 2 \rfloor$, each of $`10\,000`$ draws takes $2h$ of every task's baseline values without replacement, labels $h$ of them baseline and $h$ candidate, and computes the statistic. The raw band $r$ is the $`\lceil (1-\alpha) \cdot 10\,000 \rceil`$-th smallest $|\text{statistic}|$. It is rescaled to the comparison's run counts by the ratio of the variances of a difference of means:

$$\text{band} = r \sqrt{\frac{\operatorname{mean}_i 1/k^c_i + \operatorname{mean}_i 1/k^b_i}{2/h}}$$

When some task has fewer than two counted baseline runs, $h = 0$, there is no band, and the report is uncalibrated.

**Smallest detectable change.** $\delta = (z_{1-\alpha/2} + z_{0.8}) \sigma_0$, the change found with 80% power, where $\sigma_0$ is the standard deviation of the statistic under the null: for resolved with the exact test, $\sigma_0^2 = \frac{1}{n^2} \sum_i \left(\frac{N_i}{k^b_i k^c_i}\right)^2 \frac{k^c_i s_i (N_i - s_i)(N_i - k^c_i)}{N_i^2 (N_i - 1)}$ with $N_i = k^b_i + k^c_i$; otherwise the standard deviation over the $B$ relabeling draws (Miller 2024, eq. 10, conditional on the tasks). Normal quantiles use AS 241 (Wichura 1988). It is computed before the Holm correction and without the noise band. It is not reported when $\delta = 0$; for resolved also when $p_{\min} > \alpha$ or $\delta \ge 1$ (100 points).

**Smallest attainable p.** For resolved with the exact test, $p_{\min} = \min(1,\ 2 \min(P(D = D_{\min}), P(D = D_{\max})))$ over the null distribution; with one run per side on every task and $d$ tasks whose two runs differ, $p_{\min} = 2 \cdot 0.5^d$. When $p_{\min} > \alpha$, the report says no change could have been detected. The Monte Carlo test cannot give less than $2/(B+1)$; it reports no $p_{\min}$.

**Seeds.** Every draw comes from a mulberry32 generator seeded with a fixed base seed XOR the FNV-1a hash of a label naming the measure and the quantity, so the same records give the same report, and adding a measure does not change another's draws.

## Non-inferiority of resolved

With $d_i = \bar c_i - \bar b_i \in [-1, 1]$, the evidence against $H_0$: the mean over tasks of the expected differences $\operatorname{E} d_i$ is at most $\mu_0$, for $\mu_0 \in (-1, 1)$, averages 100 constant bets (Waudby-Smith & Ramdas 2024):

$$E(\mu_0) = \frac{1}{100} \sum_{g=1}^{100} \prod_i \bigl(1 + \lambda_g (d_i - \mu_0)\bigr), \qquad \lambda_g = \frac{g/100}{1 + \mu_0}.$$

Every factor is $\ge 0$. With independent tasks, each product has expectation $\le 1$ under $H_0$ (the inequality of arithmetic and geometric means), so by Markov's inequality $P(E(\mu_0) \ge 1/a) \le a$ for any number of tasks. $E$ falls as $\mu_0$ rises; the lower bound at level $a$ is the largest $\mu_0$ with $E(\mu_0) \ge 1/a$, found by bisection, and $-1$ when none qualifies. The fixed grid of bets makes it independent of task order up to rounding and needs no seed. The bound assumes run counts that do not depend on outcomes.

resolved is **non-inferior** when $E(-\text{margin}) \ge 2/\alpha$, a one-sided test at $\alpha/2$, the low end of a two-sided $1 - \alpha$ interval. The report gives the bound at $a = \alpha/2$.

The bound and the test answer different questions: the test rejects that runs are exchangeable within tasks; the bound limits the mean difference without assuming a distribution, and is wider. A measure can therefore have moved better while its bound does not exclude a drop. The bound decides only the cost and time route.

## Multiplicity, moved, verdict

Holm (1979) at $\alpha$, on the two-sided p-values, within the quality family (resolved, tests_broken, quality) and within the efficiency family (cost, time): sort the $m$ p-values ascending and reject the $j$-th smallest ($j = 1, 2, \dots$) while $p_{(j)} \le \alpha / (m - j + 1)$.

A measure **moved** when Holm rejects it, the statistic is not 0, and $|\text{statistic}|$ exceeds the band (or there is no band). Its direction is worse when the statistic rises for tests_broken, cost or time, or falls for resolved and quality.

With $[lo, hi]$ the bootstrap interval of the change:

- resolved is **non-inferior** as above; tests_broken and quality are when a margin is declared and $lo \ge -\text{margin}$ ($hi \le \text{margin}$ for tests_broken); without a margin or an interval they are not;
- cost or time is **beyond tolerance** when it moved worse, a tolerance is declared, and $lo > \text{tolerance}$.

| verdict        | rule                                                                                                                                              |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| worse          | a quality measure moved worse, or cost or time is beyond tolerance                                                                                |
| better         | not worse, and either a quality measure moved better, or every quality measure is non-inferior, cost or time moved better and neither moved worse |
| only different | otherwise                                                                                                                                         |

Comparisons of a bootstrap interval with a margin or tolerance allow $10^{-9}$ of slack. Defaults: $\alpha$ = 0.05; margin 0.05 for resolved (5 points, below 1); no margin for tests_broken and quality; no tolerance. The resolved measure is always compared; the others can be switched off. The gate fails on worse, or on only different with `failOn: "different"`.

## Input rules

Each rule, then why it exists. An sbp row is a row in the [`plan-execute-evals/sbp-result@1` format of orchestrator-bench](https://github.com/josemanosalvas/orchestrator-bench/blob/ffb17dcf6682e1e27908eed8218706a3dba0c9c0/records/README.md#schemas-and-fields).

- **Re-grades.** sbp rows of one session (same start and end) are one run, graded by the row with the latest `graded_at`; rows without one rank first, and ties go to the later line. A re-grade is not a new run; counting it would add a repeat that never ran.
- **Infrastructure failures.** sbp sessions with no output tokens, no cost and an empty patch are `infra_error`; the earliest real session of a run, by `started_at`, counts and later ones are set aside. `ok` runs in the tool's own record format with `cost_usd` 0 are refused when cost is compared; an unresolved one is probably an infrastructure failure. The agent never ran, so the run says nothing about the setup; counted as a task failure, it charges an outage to the setup that had it.
- **Void runs.** `void` and `infra_error` runs are not counted, and a task with no counted run is refused. A run that broke a rule does not measure the task.
- **Selective reruns.** Extra repeats only on tasks unresolved at their lowest repeat are refused. Rerunning only failures gives them more chances and inflates the resolve rate.
- **Balanced repeats.** Every task must have the same repeats, each once. Repeats chosen per task can depend on outcomes; `--reps` selects the repeats every task has.
- **Mixed fingerprints.** Counted runs of one setup must share one fingerprint, unless allowed. A setup is one shipped configuration; mixed runs compare a blend. An sbp run that stopped before a phase shows no thinking level for it and takes the level the other runs of its arm show, when they all show one: what a run never reached is unknown, not different.
- **Task sets.** Both setups must cover the same tasks. Inference is paired by task; an unpaired task has no difference.
- **Measures.** An optional measure must be on every counted run or on none, and cost and time must be above 0 on every counted run unless the measure is switched off. A resample or relabeling can otherwise leave a total at 0, where the log ratio is undefined.

## Limits

- Inference is about these tasks, not about tasks in general.
- The noise band measures rerun noise within the baseline's repeats. It does not see drift between batches run at different times, nor the effect of harmless prompt changes.
- The rescaling of the band matches the variance exactly only for a mean difference with the same run counts on every task; for the log ratio and for unequal run counts it is an approximation.
- Bootstrap intervals are too narrow when few tasks differ (Bowyer, Aitchison & Ivanova 2025). A change is therefore called on the tests, never on an interval excluding 0, and a report can show such an interval next to "no change detected". The non-inferiority of tests_broken and quality and the tolerance decisions still rest on these intervals.
- The betting bound of resolved is conservative: in simulation at the boundary it claims non-inferiority in at most about 0.6% of runs, often none, against a nominal 2.5%, and it needs about two to four times the tasks an asymptotic interval would.
- Each family is held at alpha separately. With tolerances declared, identical setups can fail the gate more often than alpha/2: about 6% in simulation with a tolerance of 0 on cost and time and three repeats.
- Exact conditional tests are conservative: the attained level is at most $\alpha$, often below it.
- The seeded draws make results reproducible, not exact: the Monte Carlo p-values, intervals and bands are estimates.

## References

- Miller (2024). Adding Error Bars to Evals. [arXiv:2411.00640](https://arxiv.org/abs/2411.00640). Paired per-task inference with repeats averaged; the detectable-effect formula (eq. 10).
- Bowyer, Aitchison & Ivanova (2025). Position: Don't Use the CLT in LLM Evals With Fewer Than a Few Hundred Datapoints. [arXiv:2503.01747](https://arxiv.org/abs/2503.01747). Normal-approximation and bootstrap intervals fail at this size. They recommend Wilson and Bayesian intervals; the exact and randomization tests here are this tool's choice.
- Bjarnason, Silva & Monperrus (2026). On Randomness in Agentic Evals. [arXiv:2602.07150](https://arxiv.org/abs/2602.07150). The size of run-to-run variation.
- Phipson & Smyth (2010). Permutation P-values Should Never Be Zero. Statistical Applications in Genetics and Molecular Biology 9(1).
- Waudby-Smith & Ramdas (2024). Estimating Means of Bounded Random Variables by Betting. Journal of the Royal Statistical Society Series B 86(1). [arXiv:2010.09686](https://arxiv.org/abs/2010.09686). The betting lower bound of resolved.
- Holm (1979). A Simple Sequentially Rejective Multiple Test Procedure. Scandinavian Journal of Statistics 6(2), 65–70.
- Wichura (1988). Algorithm AS 241: The Percentage Points of the Normal Distribution. Applied Statistics 37(3), 477–484.
