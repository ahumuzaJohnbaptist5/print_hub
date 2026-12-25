#!/usr/bin/env bash
# Build everything: React frontend first, then Django static files and migrations.
set -o errexit
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

cd "$ROOT/frontend"
npm install --no-audit --no-fund
npm run build

cd "$ROOT/backend"
pip install -r requirements.txt
python manage.py collectstatic --noinput
python manage.py migrate --noinput
