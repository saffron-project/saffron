#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p results
BIN=./spike-desktop
if [ ! -x "$BIN" ] && [ -f ./spike-desktop.exe ]; then BIN=./spike-desktop.exe; fi

wait_for_file() {
  local path="$1"
  local tries="$2"
  for ((i=0; i<tries; i++)); do
    if [ -s "$path" ]; then return 0; fi
    sleep 1
  done
  echo "timed out waiting for $path" >&2
  return 1
}

stop_process() {
  local pid="$1"
  if kill -0 "$pid" 2>/dev/null; then
    if command -v taskkill >/dev/null 2>&1; then
      taskkill //PID "$pid" //F >/dev/null 2>&1 || true
      sleep 2
      return 0
    else
      kill "$pid" 2>/dev/null || true
      sleep 1
      kill -9 "$pid" 2>/dev/null || true
    fi
  fi
  wait "$pid" 2>/dev/null || true
}

rm -f results/saffron-sp4-close.json
SPIKE_CLOSE_LOG="$PWD/results/saffron-sp4-close.json" SPIKE_MODE=sp4 SPIKE_REPORT_DIR="$PWD/results" "$BIN" >results/sp4-app.log 2>&1 &
sp4_pid=$!
sp4_done=0
for ((i=0; i<25; i++)); do
  if ! kill -0 "$sp4_pid" 2>/dev/null; then sp4_done=1; break; fi
  sleep 1
done
if [ "$sp4_done" != 1 ]; then
  echo "sp4 process did not exit after save-complete close" >&2
  cat results/sp4-app.log >&2 || true
  stop_process "$sp4_pid"
  exit 1
fi
wait "$sp4_pid" || true
cat results/saffron-sp4-close.json
node -e 'const fs=require("fs"); const x=JSON.parse(fs.readFileSync("results/saffron-sp4-close.json","utf8")); if(x.stage!=="closing") throw new Error("unexpected stage "+x.stage); if(!x.events.some(e=>e.type==="cancelled")||!x.events.some(e=>e.type==="save-complete")) throw new Error("missing close events"); console.log("sp4 close state accepted")'

if [ "$(uname -s)" = "Darwin" ]; then
  rm -f results/saffron-sp4-close.json
  SPIKE_CLOSE_LOG="$PWD/results/saffron-sp4-close.json" SPIKE_MODE=sp4quit SPIKE_REPORT_DIR="$PWD/results" "$BIN" >results/sp4quit-app.log 2>&1 &
  sp4quit_pid=$!
  sp4quit_done=0
  for ((i=0; i<25; i++)); do
    if ! kill -0 "$sp4quit_pid" 2>/dev/null; then sp4quit_done=1; break; fi
    sleep 1
  done
  if [ "$sp4quit_done" != 1 ]; then
    echo "sp4quit process did not exit after save-complete quit" >&2
    cat results/sp4quit-app.log >&2 || true
    stop_process "$sp4quit_pid"
    exit 1
  fi
  wait "$sp4quit_pid" || true
  cat results/saffron-sp4-close.json
  node -e 'const fs=require("fs"); const x=JSON.parse(fs.readFileSync("results/saffron-sp4-close.json","utf8")); if(x.stage!=="closing") throw new Error("unexpected quit stage "+x.stage); if(!x.events.some(e=>e.type==="cancelled")||!x.events.some(e=>e.type==="save-complete")) throw new Error("missing quit events"); console.log("sp4 quit state accepted")'
fi

rm -f results/saffron-sp5-results.json
SPIKE_MODE=sp5 SPIKE_REPORT_DIR="$PWD/results" "$BIN" >results/sp5-app.log 2>&1 &
sp5_pid=$!
if ! wait_for_file results/saffron-sp5-results.json 15; then
  cat results/sp5-app.log >&2 || true
  stop_process "$sp5_pid"
  exit 1
fi
cat results/saffron-sp5-results.json
node tools/check_reports.mjs sp5 results
stop_process "$sp5_pid"

rm -f results/saffron-sp6-results.json results/saffron-sp6-results-one.json
SPIKE_MODE=sp6 SPIKE_REPORT_DIR="$PWD/results" "$BIN" >results/sp6-app.log 2>&1 &
sp6_pid=$!
if ! wait_for_file results/saffron-sp6-results.json 20 || ! wait_for_file results/saffron-sp6-results-one.json 5; then
  cat results/sp6-app.log >&2 || true
  stop_process "$sp6_pid"
  exit 1
fi
cat results/saffron-sp6-results-one.json
cat results/saffron-sp6-results.json
node tools/check_reports.mjs sp6 results
stop_process "$sp6_pid"
