#!/usr/bin/env sh
# Pulse — запуск на macOS / Linux:  ./start.sh   (перевірка моделі: ./start.sh --check)
cd "$(dirname "$0")/backend" || exit 1
for PY in python3 python; do
  if command -v "$PY" >/dev/null 2>&1 && "$PY" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)'; then
    exec "$PY" run.py "$@"
  fi
done
echo "Pulse потребує Python 3.10+: https://www.python.org/downloads/" >&2
exit 1
