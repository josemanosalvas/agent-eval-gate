#!/usr/bin/env bash
# Runs the built command line on the synthetic example records and checks each verdict and exit
# code: same -> only different (0), better -> better (0), worse -> worse (1).
# Reports go to $GITHUB_STEP_SUMMARY when it is set, otherwise to stdout.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

failed=0

# check <candidate> <expected verdict heading> <expected exit code>
check() {
  local candidate="$1" verdict="$2" want="$3" report code=0
  report="$(node dist/cli.js examples/baseline.jsonl "examples/${candidate}.jsonl" \
    --baseline baseline --candidate "${candidate}" --format markdown)" || code=$?
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    printf '%s\n\n' "${report}" >>"${GITHUB_STEP_SUMMARY}"
  else
    printf '%s\n\n' "${report}"
  fi
  if [[ "${code}" -ne "${want}" || "$(head -n 1 <<<"${report}")" != "## agent-eval-gate: ${verdict}" ]]; then
    echo "gate: ${candidate}: expected '${verdict}' with exit ${want}, got exit ${code}" >&2
    failed=1
  else
    echo "gate: ${candidate}: ${verdict}, exit ${code}"
  fi
}

check same "only different" 0
check better "better" 0
check worse "worse" 1

exit "${failed}"
