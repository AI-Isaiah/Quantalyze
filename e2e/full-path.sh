#!/usr/bin/env bash
# Starts the made-up exchange, the analytics service with its worker, and the web app, then runs
# e2e/full-path.spec.ts against them. Called by the `e2e-seeded` job of ci.yml, which has already
# booted the runner's own database, built the web app and installed the Python packages.
set -euo pipefail

# The worker claims every job it finds, so refuse any database that is not on this machine.
case "${TEST_SUPABASE_URL:?}" in
  http://127.0.0.1:* | http://localhost:*) ;;
  *) echo "::error::full-path.sh runs against a local database only"; exit 1 ;;
esac

work="$(mktemp -d)"
pids=()
finish() {
  status=$?
  if [ "$status" -ne 0 ]; then
    for log in exchange service web; do
      echo "::group::last lines of ${log}.log"
      tail -n 150 "$work/$log.log" 2>/dev/null || true
      echo "::endgroup::"
    done
  fi
  kill ${pids[@]+"${pids[@]}"} 2>/dev/null || true
  exit "$status"
}
trap finish EXIT

wait_for() { # name, pid, command that succeeds once it is ready
  local name="$1" pid="$2"
  shift 2
  for _ in $(seq 1 60); do
    if "$@" > /dev/null 2>&1; then return 0; fi
    if ! kill -0 "$pid" 2>/dev/null; then echo "::error::the ${name} exited while starting"; exit 1; fi
    sleep 1
  done
  echo "::error::the ${name} was not ready after 60 s"
  exit 1
}

FULLPATH_LAST_DAY="$(python3 -c 'from datetime import *; print((datetime.now(timezone.utc) - timedelta(days=1)).date())')"
export FULLPATH_LAST_DAY
python3 analytics-service/tests/fullpath_fake_deribit.py \
  --port 8099 --last-day "$FULLPATH_LAST_DAY" --ca-out "$work/ca.pem" > "$work/exchange.log" 2>&1 &
pids+=($!)
wait_for "made-up exchange" "$!" test -s "$work/ca.pem"
# ccxt trusts certifi's file and nothing else. This is the runner's throwaway Python.
cat "$work/ca.pem" >> "$(python3 -m certifi)"

# Jobs the seeded specs left behind would make this test wait its turn.
curl -fsS -X DELETE "$TEST_SUPABASE_URL/rest/v1/compute_jobs?status=in.(pending,failed_retry)" \
  -H "apikey: $TEST_SUPABASE_SERVICE_ROLE_KEY" \
  -H "Authorization: Bearer $TEST_SUPABASE_SERVICE_ROLE_KEY"

export INTERNAL_API_TOKEN=full-path-internal-token
export ANALYTICS_SERVICE_KEY=full-path-service-key
export ANALYTICS_SERVICE_URL=http://127.0.0.1:8002

# Every exchange call goes to the made-up exchange (WORKER_EGRESS_PROXY_*), and so does any other
# https request (HTTPS_PROXY), where it is refused: nothing here reaches a real host.
(
  cd analytics-service
  KEK="$(python3 -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())')"
  export KEK
  export SUPABASE_URL="$TEST_SUPABASE_URL" SUPABASE_SERVICE_KEY="$TEST_SUPABASE_SERVICE_ROLE_KEY"
  export SERVICE_KEY="$ANALYTICS_SERVICE_KEY"
  export WORKER_EGRESS_PROXY_URL=http://127.0.0.1:8099 WORKER_EGRESS_PROXY_APPLIES_TO_CCXT=true
  export HTTPS_PROXY=http://127.0.0.1:8099 NO_PROXY=127.0.0.1,localhost
  exec python3 -m uvicorn main:app --host 127.0.0.1 --port 8002
) > "$work/service.log" 2>&1 &
pids+=($!)
wait_for "analytics service" "$!" curl -fsS "$ANALYTICS_SERVICE_URL/health"

node_modules/.bin/next start > "$work/web.log" 2>&1 &
pids+=($!)
wait_for "web app" "$!" curl -fsS http://localhost:3000

# One attempt only: a retry would hide a path that works every second time.
PLAYWRIGHT_JSON_OUTPUT_NAME="$work/report.json" npx playwright test e2e/full-path.spec.ts \
  --workers 2 --retries 0 --timeout 240000 --reporter=list,json
if ! jq -e '.stats.expected == 4 and .stats.skipped == 0' "$work/report.json" > /dev/null; then
  echo "::error::the full-path test must run exactly 4 tests and skip none: $(jq -c .stats "$work/report.json")"
  exit 1
fi
