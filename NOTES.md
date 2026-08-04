# ContextSense 项目交接记录（NOTES）

> 依据全局 `~/.codex/AGENTS.md` 规范，将确认后的需求固化于此，供后续会话交接。

## 需求目标

依据《项目规格书：上下文感知的 AI 术语解释器（Chrome 扩展）》生成 Chrome 扩展（Manifest V3）全部源码，
并搭建 Docker 开发环境与本地 git 仓库。

## 已确认决策（2026-08-04，用户逐条确认）

1. 扩展名：**ContextSense**
2. `host_permissions`：`https://*/*`（支持用户自定义任意 Base URL）
3. 模式二：用户在设置页自选 AI 网页版（DeepSeek / Qwen / 豆包 / Kimi / 自定义 URL），默认 DeepSeek
4. Readability.js：直接引入官方未压缩源码，总体积超标后再考虑压缩

## 核心约束（验收红线）

- 模式二辅助脚本仅做输入框填充 + 发送按钮高亮，**严禁**自动触发 click（含 `.click()`、`dispatchEvent('click')`）。
- 所有 DOM 读取仅限 `document.body` 公开文本区域；禁止访问 `document.cookie`、`localStorage`、
  `sessionStorage`、`indexedDB`、密码框内容等私有数据。
- fetch 调用 AI API 需分类处理：超时 / 网络 / 401 / 403 / 429 / 5xx / 返回格式异常。
- 消息机制：popup 向 content-script 主动拉取（`GET_CONTEXT`），content-script 返回选词 + 文章上下文。

## 验收清单

- [ ] `extension/` 全部文件齐全，`manifest.json` 语法合法
- [ ] 合规静态校验通过（`dev/scripts/check-compliance.sh`）
- [ ] 单元测试通过（`npm test`：AI 错误映射、正文提取）
- [ ] 功能分支开发，Conventional Commits 原子提交

## 开发环境

- 本地 git 仓库已初始化（`main`），功能开发在 `feat/` 分支
- Docker 开发环境：`dev/compose.yaml`，测试/构建/依赖获取均在容器内执行
- 浏览器验证（E2E）：macOS 容器无法直连宿主机浏览器；Playwright 重型镜像（1.6GB）需用户确认，
  默认回退到宿主机 Google Chrome + playwright-core（装于 /tmp，不入仓库）
