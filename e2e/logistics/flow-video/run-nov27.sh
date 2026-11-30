#!/bin/bash
# Client update videos 24–27 Nov 2026: fresh demo DB + demo API (:4099, messaging mocked), then record.
# Needs: a web dev server proxying to :4099 (E2E_WEB, default https://localhost:3014 —
#   PORT=3014 REACT_APP_PROXY_TARGET=http://127.0.0.1:4099 npm start) and the admin dev server on :3012 → :4099
#   (PORT=3012 REACT_APP_ADMIN_BASE_URL=http://localhost:4099/api/admin npm start).
#   WORK_DIR=/some/tmp ./run-nov27.sh                    full recording → docs/logistics/videos/client-update-nov27/*.mp4
#   FAST=1 DEBUG_DIR=/some/tmp WORK_DIR=… ./run-nov27.sh  dry run (no recording)
#   ONLY=01,04 …                                          record only those
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"; cd "$HERE"
PID=$(ss -ltnp | grep ':4099 ' | grep -oP 'pid=\K[0-9]+' | head -1); [ -n "${PID:-}" ] && kill "$PID" && sleep 1
mkdir -p "$WORK_DIR"
: > ../flow-demo/outbox.jsonl
DB_URL=mongodb://localhost:27017/SimbaTaskerFlowDemo node ../flow-demo/seed-demo-db.js --reset >/dev/null
nohup ./start-api.sh > "$WORK_DIR/api.log" 2>&1 &
for i in $(seq 1 40); do curl -s -o /dev/null -m 2 http://127.0.0.1:4099/ && break; sleep 1; done
export DB_URL=mongodb://localhost:27017/SimbaTaskerFlowDemo MOCK_OUTBOX="$HERE/../flow-demo/outbox.jsonl"
export E2E_WEB="${E2E_WEB:-https://localhost:3014}" E2E_ADMIN_WEB="${E2E_ADMIN_WEB:-http://localhost:3012}"
node record-nov27.js; RC=$?
echo "exit $RC"; exit $RC
