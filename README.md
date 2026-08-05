# ContextSense — 上下文感知的 AI 术语解释器（Chrome 扩展）

选中网页上的专业术语，扩展自动提取当前文章正文作为语境，调用 AI 给出该术语在**当前语境**下的精确释义。
支持 API 直连与 AI 网页版两种模式，Manifest V3，原生 JS，无任何构建依赖。

## 功能特性

- **双模式**：弹窗顶部切换「API」与「网页版」，状态独立；API 支持自定义 Base URL 与模型，
  网页版可选 DeepSeek / 通义千问 Qwen / 豆包 / Kimi / 自定义网址。
- **右键快捷解释**：选中术语后右键 → 「ContextSense 解释该术语」，释义浮层出现在鼠标附近并流式渲染；
  重新选词后浮层重新定位并重新解释。
- **解释模式切换**：非专业（通俗简短 ≤200 字，默认，节省 token）/ 专业（四段式详解 ≤400 字），
  弹窗与右键浮层共用同一配置。
- **流式输出**：结果逐字渲染，Markdown 排版，长结果（>600 字）可一键在内容页打开完整大卡片。
- **连接优化**：超时时间可配置（默认 10 秒），网络失败自动重试至多 3 次，错误按类型细分提示。
- **Token 统计**：每次调用显示本次用量，累计用量仅存于本机 `chrome.storage.local`，可随时重置。

## 安装

### 方式一：Release 安装包（推荐）

1. 在 [Releases](https://github.com/) 页面下载最新版 `ContextSense-vX.Y.Z.zip` 并解压。
2. 打开 `chrome://extensions`，开启右上角「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择解压后的目录。

### 方式二：源码加载

1. `git clone` 本仓库后，进入 `extension/` 目录。
2. 打开 `chrome://extensions`，开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择 `extension/` 目录。

## 快速开始

### API 模式

1. 点击扩展图标 → 设置（⚙），或右键扩展图标 → 选项。
2. 填入 **API Key**、**Base URL**（OpenAI 兼容接口地址，如 `https://api.deepseek.com`，不带 `/v1`）与**模型**（如 `deepseek-chat`，可直接输入任意模型名）。
3. 在网页上选中术语 → 点击扩展图标 → 「获取解释」；或直接右键 → 「ContextSense 解释该术语」。

> 模型输入框支持任意 OpenAI 兼容模型名（如 `gpt-4o-mini`、`qwen-plus`、`glm-4-flash`），
> 不局限于下拉建议列表，配合对应服务商的 Base URL 与 API Key 即可使用。

### 网页版模式

1. 弹窗切换到「网页版」，选择目标 AI 网站（DeepSeek / Qwen / 豆包 / Kimi / 自定义网址）。
2. 在网页上选中术语 → 点击扩展图标，扩展会打开对应 AI 网站并填入术语与文章背景。
3. 确认无误后手动点击发送按钮即可（扩展**不会**自动发送）。

## 隐私与合规

- 仅读取当前页面 `document.body` 的公开文本，用于生成上下文；不访问 Cookie、本地存储、输入框内容。
- API Key 仅保存在 `chrome.storage.sync`，不上传任何服务器。
- 网页版模式只填充输入框并高亮发送按钮，**不自动点击发送**。

## 目录结构

```text
extension/            Chrome 扩展源码（Manifest V3，原生 JS）
├── manifest.json
├── background.js     Service Worker：网页版模式（打开 AI 网站 + 注入填充脚本）
├── content-script.js 选词监听、DOM 公开文本提取、响应弹窗消息
├── popup/            弹窗界面
├── options/          设置页（API Key / Base URL / 模型 / 网页版选择）
├── libs/
│   ├── readability.js 正文提取（Readability.js，Apache-2.0）
│   ├── extractor.js  正文提取封装
│   ├── ai.js         AI 调用封装（错误分类 + 重试）
│   ├── md.js         Markdown 渲染（链接安全 + 防 XSS）
│   └── popover.js    右键释义浮层
└── icons/            扩展图标
```

## 许可

本项目采用 [MIT License](LICENSE)。其中 `extension/libs/readability.js` 来自
[Mozilla Readability](https://github.com/mozilla/readability)，遵循 Apache License 2.0，
声明见 `extension/libs/readability.LICENSE`。
