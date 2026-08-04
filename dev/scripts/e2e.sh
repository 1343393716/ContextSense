#!/usr/bin/env bash
# 容器内运行 E2E（真实 Chromium 加载扩展，xvfb 无头显示）
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
docker compose -f dev/compose.yaml --profile e2e run --rm e2e \
  bash -c "cd /workspace && xvfb-run -a node tests/e2e/e2e.test.js"
