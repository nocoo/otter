#!/usr/bin/env bash
set -euo pipefail
bun run --cwd apps/api cf:typegen >/dev/null
for ws in packages/core apps/cli apps/web packages/api apps/api; do
  bun check --no-script -p "$ws"
done
