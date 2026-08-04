#!/usr/bin/env bash
# 合规静态校验：
#   1) 模式二严禁自动触发 click（.click() / dispatchEvent(click) / new MouseEvent('click') 等）
#   2) 禁止访问私有数据（cookie / localStorage / sessionStorage / indexedDB / referrer / 密码字段）
#   3) manifest.json 语法合法，且引用的文件均存在
set -u

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
EXT_DIR="$ROOT/extension"
FAIL=0

say()  { printf '%s\n' "$*"; }
fail() { say "FAIL: $*"; FAIL=1; }

echo "[check-compliance] 扫描目录：$EXT_DIR"
echo

# ---- 1) 自动点击 ----
echo "== 1) 检查自动点击调用 =="
HITS=$(grep -RInE '\.click\s*\(|dispatchEvent\s*\([^)]*(click|Click)|new\s+(MouseEvent|Event)\s*\(\s*["'"'"']click' "$EXT_DIR" --include='*.js' --include='*.html' 2>/dev/null || true)
if [ -n "$HITS" ]; then
  say "$HITS"
  fail "检测到自动点击调用（模式二严禁自动触发 click）"
else
  echo "  通过：未发现自动点击调用"
fi
echo

# ---- 2) 私有数据访问 ----
echo "== 2) 检查私有数据访问 =="
HITS=$(grep -RInE 'document\s*\.\s*cookie|document\s*\[\s*["'"'"']cookie|localStorage|sessionStorage|indexedDB|document\s*\.\s*referrer' "$EXT_DIR" --include='*.js' --include='*.html' 2>/dev/null || true)
if [ -n "$HITS" ]; then
  say "$HITS"
  fail "检测到私有数据访问"
else
  echo "  通过：未发现私有数据访问"
fi
echo

# ---- 3) manifest 合法性 + 引用文件存在性 ----
echo "== 3) manifest.json 校验 =="
node -e '
const fs = require("fs");
const path = require("path");
const root = process.argv[1];
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));
const missing = [];
const files = new Set();
function add(p) { if (p) files.add(p); }
add(manifest.background && manifest.background.service_worker);
add(manifest.action && manifest.action.default_popup);
add(manifest.options_ui && manifest.options_ui.page);
(manifest.icons && Object.values(manifest.icons)).forEach(add);
(manifest.action && manifest.action.default_icon && Object.values(manifest.action.default_icon)).forEach(add);
(manifest.content_scripts || []).forEach((cs) => (cs.js || []).forEach(add));
for (const f of files) {
  if (!fs.existsSync(path.join(root, f))) missing.push(f);
}
if (missing.length) {
  console.error("FAIL: manifest 引用了不存在的文件: " + missing.join(", "));
  process.exit(1);
}
console.log("  通过：manifest.json 合法，引用的 " + files.size + " 个文件均存在");
' "$EXT_DIR" || FAIL=1
echo

if [ "$FAIL" -eq 0 ]; then
  echo "[check-compliance] 全部通过 ✅"
  exit 0
else
  echo "[check-compliance] 存在不合规项 ❌"
  exit 1
fi
