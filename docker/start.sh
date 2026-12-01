#!/bin/sh
set -e

echo "Starting OncoPath Python Model Service on 127.0.0.1:8000..."
cd /app/model_service
/opt/venv/bin/uvicorn main:app --host 127.0.0.1 --port 8000 &
PY_PID=$!

# Wait for Python service readiness before starting Express API
i=0
until curl -sf http://127.0.0.1:8000/health >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -ge 60 ]; then
    echo "Python model service failed health check timeout"
    kill "$PY_PID" 2>/dev/null || true
    exit 1
  fi
  sleep 1
done

echo "Starting OncoPath Node.js API on port ${PORT:-7860}..."
cd /app/server
exec node index.js
