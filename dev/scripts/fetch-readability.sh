#!/usr/bin/env bash
# 获取官方 Readability.js（@mozilla/readability，MIT）到 extension/libs/，幂等。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
TARGET="$ROOT/extension/libs/readability.js"

if [ -s "$TARGET" ] && grep -q 'function Readability' "$TARGET"; then
  echo "[fetch-readability] 已存在，跳过：$TARGET"
  exit 0
fi

mkdir -p "$ROOT/extension/libs"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cd "$TMP"
echo "[fetch-readability] 从 npm 获取 @mozilla/readability ..."
npm pack @mozilla/readability --silent
TARBALL="$(ls ./*.tgz | head -1)"
tar xzf "$TARBALL"
cp package/Readability.js "$TARGET"

# 体积控制：terser 压缩（总体积预算 < 200KB）
echo "[fetch-readability] terser 压缩中..."
npx --yes terser "$TARGET" -c -m -o "$TARGET.tmp" && mv "$TARGET.tmp" "$TARGET"

if [ -s "$TARGET" ] && grep -q 'function Readability' "$TARGET"; then
  echo "[fetch-readability] 完成：$(wc -c < "$TARGET") bytes -> $TARGET"
else
  echo "[fetch-readability] 失败：下载内容不合法" >&2
  exit 1
fi
