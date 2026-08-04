# 项目规格书：上下文感知的 AI 术语解释器（Chrome 扩展）

## 1. 项目概述

开发一个轻量级 Chrome 浏览器扩展（Manifest V3）。用户在浏览网页时，选中任意专业术语或缩写（如 MCP、LLM、MVP），插件自动提取当前文章的主体内容作为上下文背景，借助大语言模型（AI）给出该术语在此特定语境下的精确释义，避免多义词歧义。

## 2. 核心设计原则

- **轻量优先**：总体积控制在 200KB 以内，无重型框架依赖。
- **隐私与合规**：只读取用户当前视窗内的公开 DOM 文本（无需登录即可阅读的内容），绝不读取 Cookie、Token 或任何私有数据，不模拟登录态，不发送额外网络请求获取用户隐私。
- **双模式运行（兼顾便捷与稳定）**：
  - **模式一（主推）**：用户自愿填写第三方 AI 平台的 API Key（如 DeepSeek），插件通过 HTTPS 直连官方接口，响应快，无风控。
  - **模式二（降级辅助）**：未配置 Key 时，可点击“免费试用”，插件自动打开 AI 网页版（如 DeepSeek Web），半自动填入问题与上下文，引导用户手动发送并粘贴回答（禁止全自动点击，防封号）。

## 3. 技术选型（严格控制体积）

- **开发语言**：原生 JavaScript（ES6+），不使用 React/Vue 等框架，避免额外的 runtime 体积。
- **构建工具**：无打包工具，直接编写源码，保持结构清晰。
- **DOM 解析**：仅当需要提取文章主体时，引入 Mozilla's Readability.js（压缩后 ~8KB），用于去除广告/导航，获取纯净正文。
- **网络请求**：浏览器原生 fetch API，零依赖。
- **数据存储**：chrome.storage.sync 或 chrome.storage.local，零依赖。
- **UI 界面**：纯原生 HTML + CSS，不使用 UI 库，图标采用内联 SVG 或极简字体图标。
- **总体积预估**：核心代码 + Readability.js + 资源文件 < 150KB。

## 4. 目录结构

```text
extension/
├── manifest.json          # Manifest V3，声明权限与入口
├── background.js          # Service Worker（后台常驻）
├── content-script.js      # 注入到所有网页的脚本（选词监听、DOM 读取）
├── popup/
│   ├── popup.html         # 点击插件图标弹出的窗口
│   └── popup.js           # 弹窗逻辑（调用 AI、显示结果）
├── options/
│   ├── options.html       # 设置页面（输入 API Key 等）
│   └── options.js
├── libs/
│   └── readability.js     # 从 CDN 或官方仓库获取的 Readability 压缩版本
└── icons/                 # 各种尺寸的图标（16/48/128）
```

## 5. 功能流程详解

### 5.1 数据流（用户操作路径）

1. **用户划词** → content-script.js 监听 mouseup 事件，获取 `window.getSelection().toString()`。
2. **提取文章上下文** → 同一 content-script 使用 `document.querySelector('article')` 或调用 Readability 解析正文，提取标题和正文前 500 字作为背景。
3. **唤起弹窗** → 点击插件图标时，popup.js 向当前标签页的 content-script 发送消息（`chrome.tabs.sendMessage`），主动拉取最新选词和上下文。
4. **模式判断** → popup.js 读取 `chrome.storage.sync` 中的 `apiKey`。
   - 如果存在 → 模式一：直接使用 fetch 调用 AI API，显示结果。
   - 如果不存在 → 模式二：显示“免费试用”按钮，点击后执行降级流程。
5. **展示结果** → 将释义以卡片形式显示在 Popup 中，支持复制。

### 5.2 模式一：API 直连（稳定可靠）

**存储项**：`apiKey`（字符串）、`baseUrl`（如 `https://api.deepseek.com`）、`model`（如 `deepseek-chat`）。

**请求封装示例（popup.js 中调用）**：

```javascript
async function callAI(apiKey, baseUrl, model, systemPrompt, userPrompt) {
  const resp = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      max_tokens: 300,
      stream: false,
    }),
  });
  if (!resp.ok) throw new Error(await resp.text());
  const data = await resp.json();
  return data.choices[0].message.content;
}
```

**错误处理**：网络超时、401（Key 无效）、429（限流）需分别给用户友好提示。

### 5.3 模式二：网页版半自动辅助（防风控）

**触发条件**：用户点击“免费试用”按钮。

**执行步骤（在 background.js 中处理）**：

1. 使用 `chrome.tabs.create({ url: 'https://chat.deepseek.com/', active: true })` 新建标签页。
2. 等待页面加载完成（`tabs.onUpdated` 检测 `status === 'complete'`）。
3. 使用 `chrome.scripting.executeScript` 注入辅助函数：
   - 定位 textarea（根据 placeholder 或 class 特征）。
   - 拼接提示词：“文章背景：xxx\n待解释词汇：xxx”。
   - 将内容设置为 `textarea.value` 并派发 input 事件（兼容 React 绑定）。
   - 高亮发送按钮（添加 class 或边框）。
   - **禁止自动点击发送**，避免触发 Cloudflare 验证码。
4. 提示用户：“已帮您填入问题，请手动点击发送，待 AI 回复后复制内容，回到插件弹窗粘贴。”
5. 用户复制后，在 Popup 中粘贴，插件显示释义。

## 6. 合规与反爬虫风险说明（重要）

### 数据来源合规

插件仅读取当前用户浏览器中已渲染的公开文本（`document.body.innerText` 或 article 内容）。这些内容无需登录即可查看，属于用户合法访问范畴。

### 不涉及爬虫行为

- 不发起任何后台批量请求。
- 不模拟登录，不携带 Cookie/JWT/Authorization 头。
- 不绕开 robots.txt 或验证码。
- 仅针对用户主动划词的单次、本地、辅助性操作，符合“合理使用”原则。

### 平台协议遵守

虽部分网站有“禁止自动化提取”的声明，但司法实践普遍认为非商业、单次、用户主动触发的辅助工具不构成侵权。本插件不存储、不传播提取的内容。

### 用户数据隐私

不收集任何用户信息，所有 API Key 仅保存在用户本地存储中，不上传任何服务器。

## 7. UI 与交互细节（popup.html）

- **默认状态**：显示“请先在页面上选中一个术语”的提示（若未选中）。
- **选中状态**：展示选中的词语 + “获取解释”按钮。
- **加载状态**：旋转动画 + “正在思考...”。
- **结果展示**：卡片样式，清晰显示释义，底部提供“复制”按钮。
- **异常状态**：根据错误类型显示对应提示，并提供“重新尝试”或“前往设置”按钮。

## 8. 设置页面（options.html）

- **输入框**：API Key（密码模式，可切换显示）。
- **下拉框或输入框**：Base URL（默认 `https://api.deepseek.com`）。
- **下拉框**：模型选择（默认 `deepseek-chat`）。
- **保存按钮**：存入 `chrome.storage.sync`。
- **清除按钮**：清空配置，切换回“免费试用”模式。

## 9. 开发排期（Codex 生成顺序建议）

- **Phase 0**：manifest.json 和基础目录结构。
- **Phase 1**：content-script.js + popup 基本通信（选词传递）。
- **Phase 2**：实现模式一（API 调用）并在 popup 中展示结果。
- **Phase 3**：实现 options 页面，支持 Key 的保存与读取。
- **Phase 4**：实现模式二（半自动网页版填充），确保不自动点击发送。
