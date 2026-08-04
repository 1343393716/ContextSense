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

---

# v0.2 需求（2026-08-04 已确认，分支 feat/popup-enhancement）

## 来源
首轮冒烟测试反馈（tests/manual-smoke.md）：API 模式 A/B/C 全部通过，模式二暂缓测试。

## 已确认决策
1. 弹窗双模式「标签页」切换（方案 A：本轮不做右键菜单/鼠标浮层，放下一迭代）
2. 长结果展示：弹窗内预览 + 「在页面查看完整释义」→ content-script 内容页大卡片（阈值 600 字）
3. Token 统计：本次用量（popup 结果卡）+ 累计用量（chrome.storage.local，options 展示并支持重置）
4. 模式一改为流式输出（stream:true + SSE 逐字渲染；stream_options.include_usage 取 token）
5. 连接优化：超时默认 10s、options 可配置（5–120s）；网络失败自动重试 1 次；错误提示细分
6. E1–E3 隐私项本轮跳过

## 验收清单（v0.2）
- [ ] popup 顶部「模式一/模式二」标签切换，状态独立
- [ ] 模式一结果流式逐字渲染；本次 token 用量展示；累计统计可重置
- [ ] 结果 > 600 字时弹出「在页面查看完整释义」→ 内容页大卡片（可滚动、可复制、可关闭）
- [ ] 超时默认 10s 可配置；断网自动重试 1 次
- [ ] 单元测试 + 合规校验通过

## v0.2.1 决策（2026-08-04）

- 网络失败自动重试次数由 1 次调整为 **3 次**（用户确认「重试3次保底」），v0.2 已完成并合并回 main。
- v0.2 冒烟复测 F1–F10 全部通过（tests/manual-smoke.md）。

## v0.3 需求（2026-08-04 已确认，分支 feat/right-click-popover）

### 已确认决策
1. 菜单项文案：「ContextSense 解释该术语」，contexts: selection
2. 数据来源：浮层默认走模式一（API）；未配置 Key 时浮层内提示「前往设置」（不做免费试用入口）
3. 浮层尺寸：固定宽度 ~360px，最大高度 ~60vh，内容区滚动；长内容（>350 字）复用「在页面查看完整释义」大卡片
4. 菜单项固定显示（contexts: selection 保证有选中文本）
5. 重选词行为：浮层立即移动到新选区附近；仅当新选词与上次不同时重新请求
6. 关闭方式：ESC / 关闭按钮 / 点击浮层外（点击产生新选区时改为重定位+重解释）

### 实现要点
- manifest 新增权限：contextMenus
- background：注册右键菜单；接收 content-script 的 POPOVER_EXPLAIN，读取配置调 callAIStream，
  按 requestId 回传 POPOVER_STREAM / POPOVER_DONE / POPOVER_ERROR；完成时累计 token 到 storage.local
- content-script：SHOW_POPOVER 建浮层（fixed 定位，computePopoverPosition 计算位置）；
  监听 mouseup：新选区非空则重定位、选词变化则重新请求；无选区则关闭
- libs/popover.js：纯函数计算浮层位置（下方优先，越界翻上，水平 clamp），可单测
- 合规红线不变：浮层只读 AI 返回文本，不触碰页面私有数据，无自动点击

## v0.4 决策（2026-08-04）

- **Markdown 渲染**：AI 输出按 Markdown 渲染（新增 libs/md.js 轻量渲染器，先转义再渲染防 XSS），
  应用于弹窗结果/流式区/粘贴结果、右键浮层与页面大卡片。
- **体积回归**：引入 md.js 后总体积 208K 超出 200K 预算，Readability.js 改用 terser 压缩
  （90K -> 32K），总体积回落至 152K；压缩步骤已固化到 dev/scripts/fetch-readability.sh。
- v0.3 冒烟测试 G1–G9 全部通过（tests/manual-smoke.md）。

## v0.4 复测反馈（2026-08-04，H1–H9）

- 用户反馈：H1–H7 `❌ 失败`（浮层/弹窗显示原始 Markdown 符号，未渲染）、H8 `⚪ 未测`、H9 `✅ 通过`（复制为原始文本）。
- 根因分析：仓库代码容器内验证 49/49 测试通过、合规通过；md.js 对用户样例文本渲染正常
  （粗体/标题/列表/代码块/引用/链接均 OK）。H1–H7 全部显示原始符号 ⇒ 浏览器运行的是旧版
  content-script（扩展重载后测试页未强刷），**非代码缺陷**。
- 复测步骤：
  1. chrome://extensions → ContextSense → 点「重新加载」
  2. 测试页 Cmd+Shift+R 强刷（关键：content-script 需重新注入）
  3. 页面控制台执行 `typeof window.ContextMD`，应为 `object`
  4. 重测 H1–H9
- 失败截图归档：tests/screenshots/h1-raw-md.png

### 复测结论（2026-08-04 第二轮）

- 重载扩展 + 强刷页面后：H1–H4 / H6 / H7 / H9 `✅ 通过`，H5 / H8 `⚪ 未测`（单测已覆盖：链接安全属性、
  HTML 转义防 XSS）。根因确认为旧版 content-script 未更新。
- 注意：content-script 运行在**隔离世界**，页面主世界控制台 `typeof window.ContextMD` 恒为
  `undefined`，不能作为加载判断依据；以行为表现（Markdown 是否渲染）为准。

### 补测结论（2026-08-04 第三轮）

- H5 / H8 经临时系统提示词（含虚拟链接 + `<script>` 演示）补测通过：
  链接可点击且新标签页打开；`<script>` 原样显示为文本、未执行。H1–H9 全部通过。
- 补测后已撤销 ai.js 的临时提示词改动（git revert e4fcafe），不再包含虚拟链接/脚本格式。

## v0.5 需求（2026-08-04 已确认，分支 feat/output-mode-toggle）

### 已确认决策
1. 方案：**按钮切换「非专业 / 专业」两种解释模式**（不采用模型自主判断，避免额外 token 开销）
2. 默认模式：**非专业**（casual，通俗简短 ≤200 字，不强制四段式）
3. 专业模式：保持现状（四段式详解：全称/含义/示例/补充，≤400 字）
4. 右键浮层共用同一配置（storage.sync.explainMode）
5. 非专业模式要求：不强制格式、200 字以内、通俗口语化、可给简短示例/类比

### 实现要点
- libs/ai.js：systemPrompt(mode) / buildMessages(term, context, mode)；callAIStream 默认 casual
- popup：模式一顶部「非专业/专业」分段切换，change 时写入 storage.sync，新请求生效
- options：模式一卡片新增「解释模式」下拉，load/save/clear 同步
- background：POPOVER_EXPLAIN 读取 config.explainMode 透传给 callAIStream
- 顺带修复：ensureContentScript 兜底注入列表补齐 libs/md.js、libs/popover.js
  （此前缺 md.js 导致「扩展更新后未刷新页面」场景下经弹窗兜底注入时 Markdown 不渲染，
  与 H1–H7 首测失败现象吻合）

### v0.5 冒烟测试（2026-08-04）

- I1–I6 全部 `✅ 通过`（非专业/专业切换、长度与格式、持久化、浮层共用、设置页同步）。
- 用户反馈（I1）：切换按钮「样式有点丑」→ 已优化为分段式控件（label + 拼接按钮 + 说明文字独立一行）。

## v0.6 决策（2026-08-04，分支 feat/chat-result-layout）

- **弹窗结果聊天式分层布局**：模式一「获取解释」后，用户输入（所选术语）与模型输出放入
  同一 `.chat-thread` 容器分层展示——用户消息右侧绿色气泡（≤80 字截断），模型输出左侧白色气泡。
- **一期范围**：专业模式四段式（全称/含义/示例/补充）全部正常渲染，不做「点击章节定位高亮」；
  该定位功能留到二期。非专业模式适配同一聊天布局（内容本身无固定章节）。
- 流式加载态同步改造：用户气泡 + 「正在思考…」→ 流式输出；移除原 spinner/result-card 样式。
- 浮层与大卡片本期不改造（后续如需再统一）。

### v0.7 视觉重做（2026-08-04，分支 feat/chat-result-layout）

- 依据用户提供的参考稿（test.html）整体推翻绿色主题，改为**蓝紫渐变主题**
  （primary #4f6ef7 → #7c5cfc，背景 #f6f8fc，文字 #0b1a33），按 360px 弹窗缩放比例适配。
- 弹窗结构重做：Logo 头部（CS 图标 + ContextSense）、胶囊模式切换（API/网页版）、
  「解释深度」胶囊（非专业/专业）、四段式标签（全称/含义/示例/补充，专业模式显示、非专业隐藏）、
  术语输入框 + 渐变「获取解释」按钮（支持直接输入术语，Enter 触发）。
- 结果区沿用 v0.6 聊天式分层（用户气泡 + 模型气泡），换用新配色。
- 四段式标签一期仅展示（全部亮起），点击定位高亮留二期。
- options 页变量、md 链接色、模式二发送按钮高亮同步替换为蓝紫主题。

### v0.7 补充决策（2026-08-04）

- 结果区移除「用户消息气泡」：术语已在顶部输入框展示，点击「获取解释」后直接输出模型回复（K1–K6 已通过）。
