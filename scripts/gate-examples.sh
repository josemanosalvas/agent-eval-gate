#!/usr/bin/env bash
# Runs the built command line on the example records and checks each verdict and exit code.
# Synthetic: same -> only different (0), better -> better (0), worse -> worse (1).
# Real: the HARD-51 records of orchestrator-bench, downloaded first -> only different (0).
# Reports go to $GITHUB_STEP_SUMMARY when it is set, otherwise to stdout.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

failed=0

# check <name> <expected verdict heading> <expected exit code> <arguments of the command line>
check() {
  local name="$1" verdict="$2" want="$3" report code=0
  shift 3
  report="$(node dist/cli.js "$@" --format markdown)" || code=$?
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    printf '%s\n\n' "${report}" >>"${GITHUB_STEP_SUMMARY}"
  else
    printf '%s\n\n' "${report}"
  fi
  if [[ "${code}" -ne "${want}" || "$(head -n 1 <<<"${report}")" != "## agent-eval-gate: ${verdict}" ]]; then
    echo "gate: ${name}: expected '${verdict}' with exit ${want}, got exit ${code}" >&2
    failed=1
  else
    echo "gate: ${name}: ${verdict}, exit ${code}"
  fi
}

synthetic() {
  check "$1" "$2" "$3" examples/baseline.jsonl "examples/$1.jsonl" --baseline baseline --candidate "$1"
}

synthetic same "only different" 0
synthetic better "better" 0
synthetic worse "worse" 1

node scripts/fetch-hard51.ts
check hard51 "only different" 0 examples/hard51.jsonl --baseline base-pi --candidate ext-pi

exit "${failed}"
