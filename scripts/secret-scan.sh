#!/usr/bin/env bash
# The secret scan of a PR or a push (Phase 310; ci.yml job `secret-scan`).
#
#   bash scripts/secret-scan.sh --self-test   prove the scan can go red, then green
#   bash scripts/secret-scan.sh               scan what the event brought
#
# WHAT IT SCANS, the same set the gitleaks action scanned: the PR's own commits or the
# pushed commits (first parent, no merges), and the full history on any other event. The
# action asked the GitHub API for a PR's commits and went red when that API failed; git
# answers the same question here.
#
# WHAT RED MEANS. Exit 2: gitleaks reported a finding. Exit 1: the scan did not cover
# every commit git lists, which is not a clean reading: gitleaks exits 0 with "0 commits
# scanned" when its own `git log` fails.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONFIG="${ROOT}/.gitleaks.toml"

# scan <git log options>: scan the repository in the current directory.
scan() {
  local opts="$1" log rc=0 want got
  log="$(mktemp)"
  # gitleaks scans a commit when its patch holds a text file with a changed line, so
  # git counts the same set.
  # shellcheck disable=SC2086  # the options are ours, and must split
  want="$(git log $opts --diff-filter=d --numstat --format='commit %H' |
    awk '/^commit /{if(h&&n)c++; h=1; n=0; next} NF>=3 && $1!="-" && ($1+$2)>0{n=1} END{if(n)c++; print c+0}')"
  gitleaks git . --config "$CONFIG" --log-opts="$opts" --redact -v --no-banner --no-color \
    --exit-code 2 2> "$log" || rc=$?
  cat "$log" >&2
  got="$(grep -aoE '[0-9]+ commits scanned' "$log" | grep -aoE '^[0-9]+' || echo none)"
  if [ "$rc" -ne 0 ] && [ "$rc" -ne 2 ]; then
    echo "::error::MEASURE_FAIL: gitleaks exited ${rc}, neither 0 (clean) nor 2 (findings)." >&2
    return 1
  fi
  if grep -aq ' ERR ' "$log" || [ "$got" != "$want" ]; then
    echo "::error::MEASURE_FAIL: gitleaks scanned ${got} of ${want} commits, or logged an error. This is not a clean reading." >&2
    return 1
  fi
  echo "secret-scan: ${got} commit(s) scanned with '${opts}', gitleaks exit ${rc}"
  return "$rc"
}

self_test() {
  local dir first planted rc
  dir="$(mktemp -d)"
  cd "$dir"
  g() { git -c user.name=selftest -c user.email=selftest@example.invalid "$@"; }
  fail() { echo "::error::MEASURE_FAIL: secret-scan self-test: $1" >&2; exit 1; }
  expect() { # expect <exit code> <git log options> <what it proves>
    rc=0
    (scan "$2") > "${dir}.out" 2>&1 || rc=$?
    [ "$rc" -eq "$1" ] || { cat "${dir}.out" >&2; fail "$3: exit ${rc}, expected $1"; }
    echo "self-test: $3 (exit $1)"
  }
  # Random on every run, so no key-shaped text is committed to this repository. The block
  # is found by its shape alone, never by luck of its entropy.
  key() { printf -- '-----BEGIN %s-----\n%s\n-----END %s-----\n' "PRIVATE KEY" "$(head -c 96 /dev/urandom | base64 | tr -d '\n')" "PRIVATE KEY"; }
  g init -q -b main
  echo base > a.txt; g add a.txt; g commit -q -m base
  first="$(g rev-parse HEAD)"
  key > src.pem; g add src.pem; g commit -q -m planted
  planted="$(g rev-parse HEAD)"
  key > .env.example; g add .env.example; g commit -q -m allowlisted
  echo more > a.txt; g add a.txt; g commit -q -m clean

  expect 2 "--no-merges --first-parent ${first}..HEAD" "a planted key inside the range is found"
  expect 0 "--no-merges --first-parent ${planted}..HEAD" "the same history after the planted commit is clean, and the allowlist of .gitleaks.toml is honoured"
  expect 1 "--no-merges --first-parent 0000000000000000000000000000000000000001..HEAD" "a range git cannot resolve is red"
  rm -rf "$dir" "${dir}.out"
  echo "secret-scan self-test passed"
}

case "${1:-}" in
  --self-test) self_test; exit 0 ;;
  "") ;;
  *) echo "usage: secret-scan.sh [--self-test]" >&2; exit 2 ;;
esac

cd "$ROOT"
case "${EVENT_NAME:?}" in
  pull_request) scan "--no-merges --first-parent ${BASE_SHA:?}..${HEAD_SHA:?}" ;;
  push) scan "--no-merges --first-parent ${BEFORE_SHA:?}..${HEAD_SHA:?}" ;;
  *) scan "--full-history --all" ;;
esac
