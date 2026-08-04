#!/usr/bin/env bash
# 宿主机 E2E（macOS：Docker 容器无法直连宿主机浏览器时的回退方案）
# 依赖：Google Chrome + playwright-core（安装到 /tmp，不进入项目仓库）
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

PW_DIR="${PW_DIR:-/tmp/contextsense-e2e}"
if [ ! -d "$PW_DIR/node_modules/playwright-core" ]; then
  echo "[e2e-local] 首次运行：安装 playwright-core 到 $PW_DIR（临时目录，不入仓库）..."
  mkdir -p "$PW_DIR"
  npm install --prefix "$PW_DIR" playwright-core --no-save --no-audit --no-fund
fi

PLAYWRIGHT_CORE_PATH="$PW_DIR/node_modules/playwright-core" \
CHROMIUM_PATH="${CHROMIUM_PATH:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}" \
node tests/e2e/e2e.test.js
