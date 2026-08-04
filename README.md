# ContextSense — 上下文感知的 AI 术语解释器（Chrome 扩展）

选中网页上的专业术语，扩展自动提取当前文章正文作为语境，调用 AI（模式一：API 直连）或
AI 网页版（模式二：半自动辅助）给出该术语在**当前语境**下的精确释义。

## 功能特性（v0.7）

- **双模式**：弹窗顶部胶囊切换「API」与「网页版」，状态独立；API 支持自定义 Base URL 与模型，
  网页版可选 DeepSeek / 通义千问 Qwen / 豆包 / Kimi / 自定义网址。
- **视觉重做（v0.7）**：蓝紫渐变主题 + 表单化弹窗——Logo 头部、「解释深度」胶囊（非专业/专业）、
  四段式标签（全称/含义/示例/补充，专业模式展示，一期仅展示不可点击）、术语输入框 + 渐变「获取解释」按钮。
- **结果区聊天式分层**：点击「获取解释」后直接输出模型回复（Markdown 渲染，无用户气泡，术语已在输入框展示）；
  流式逐字渲染，长结果（>600 字）可一键在内容页打开完整大卡片。
- **输出模式切换（v0.5）**：非专业模式通俗简短（≤200 字，默认，适合非技术/学术文档、节省 token）；
  专业模式保持四段式详解（≤400 字）。右键浮层共用该配置，设置页可同步修改。
- **右键快捷解释（v0.3）**：选中术语后右键 → 「ContextSense 解释该术语」，释义浮层出现在鼠标附近并流式渲染；
  重新选词后浮层重新定位并重新解释。
- **连接优化**：超时时间可在设置页配置（默认 10 秒），网络失败自动重试至多 3 次，错误提示按类型细分。
- **Token 统计**：每次调用显示本次用量，累计用量存入本机 `chrome.storage.local`，设置页可重置。

## 目录结构

```text
extension/            Chrome 扩展源码（Manifest V3，原生 JS，无构建工具）
├── manifest.json
├── background.js     Service Worker：模式二（打开 AI 网页版 + 注入填充脚本）
├── content-script.js 选词监听、DOM 公开文本提取、响应 popup 消息
├── popup/            弹窗（选词展示、模式一调用、结果区、模式二粘贴）
├── options/          设置页（API Key / Base URL / 模型 / AI 网页版选择）
├── libs/
│   ├── readability.js 官方 Readability.js（Apache-2.0，容器内脚本获取 + terser 压缩）
│   ├── extractor.js  正文提取（可单测，Readability 优先，语义化标签降级）
│   ├── ai.js         AI 调用封装 + 错误分类 + 重试（popup/options/浮层共用）
│   ├── md.js         Markdown 渲染（内容脚本隔离世界，链接安全 + 防 XSS）
│   └── popover.js    右键释义浮层（鼠标附近定位、流式渲染、重选词重定位）
└── icons/            16/48/128 PNG（脚本生成）
dev/                  Docker 开发环境（compose + 校验/获取脚本）
tests/                单元测试（node --test）+ 冒烟测试清单
```

## 本地开发（Docker 优先）

```bash
# 启动开发容器（首次会自动 build 镜像）
docker compose -f dev/compose.yaml up -d dev

# 在容器内执行（全部命令走容器）
docker compose -f dev/compose.yaml exec dev npm test          # 单元测试
docker compose -f dev/compose.yaml exec dev npm run check     # 合规静态校验
docker compose -f dev/compose.yaml exec dev npm run fetch:readability  # 获取 Readability.js
docker compose -f dev/compose.yaml exec dev npm run icons     # 生成图标
```

浏览器 E2E（真实浏览器加载扩展）：

```bash
# 容器方案（Playwright 官方镜像，约 1.6GB，拉取前需用户确认）
docker compose -f dev/compose.yaml --profile e2e run --rm e2e sh
# 宿主机方案（macOS 回退：需本机 Chrome，playwright-core 装到 /tmp，不入仓库）
npm run test:e2e:local
```

## 安装到 Chrome

1. 打开 `chrome://extensions`，开启「开发者模式」。
2. 点击「加载已解压的扩展程序」，选择本仓库的 `extension/` 目录。
3. 打开设置页填入 API Key（模式一）或直接使用「免费试用」（模式二）。

发布包（zip）由 `dist/` 目录生成，解压后即可按上述方式加载。

## 隐私与合规

- 仅读取当前页面 `document.body` 的公开文本；不访问 Cookie、本地存储、输入框内容。
- API Key 仅保存在 `chrome.storage.sync`，不上传任何服务器。
- 模式二只填充输入框并高亮发送按钮，**不自动点击发送**，避免触发风控。

## 规格书与文档

- 规格书：《项目规格书：上下文感知的 AI 术语解释器（Chrome 扩展）.md》
- 决策记录与测试结果：`NOTES.md`
- 冒烟测试清单：`tests/manual-smoke.md`
- 二期规划：`二期工程任务.md`
