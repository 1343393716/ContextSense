# 项目开发规范（ContextSense 项目级）

> 本文件是 **`~/.codex/AGENTS.md` 全局规范的项目级补充**，作用域为本仓库。
> 与全局规范冲突时，以本文件为准；未提及事项遵循全局规范。

## 开发环境：Docker 优先

本项目**一切开发、测试、构建命令都在 Docker 容器内执行**，宿主机只负责编辑源码与运行 `docker compose` 命令。

- 开发容器由 `dev/compose.yaml` 定义，服务名为 `dev`（Node.js + Chromium，用于单元测试与扩展 E2E 测试）。
- 仓库根目录挂载到容器 `/workspace`，容器内直接读写源码。
- 常用命令：
  ```bash
  docker compose -f dev/compose.yaml up -d dev        # 启动开发容器
  docker compose -f dev/compose.yaml run --rm dev npm test   # 在容器内跑测试
  docker compose -f dev/compose.yaml run --rm dev npm run lint # 静态检查（如配置）
  ```
- 依赖安装（npm install 等）一律在容器内执行，宿主机不装 Node 依赖。
- 未经用户确认，禁止在宿主机直接执行 `npm install`、`pip install` 等污染宿主环境的命令。
- 容器镜像拉取/依赖下载需要联网时，走 Docker daemon 网络，失败需向用户说明并请求授权。
- **大体积镜像**（预估 > 500MB，如 Playwright 全量镜像）必须事先经用户确认，优先评估轻量替代方案。
- **浏览器验证（E2E）**：macOS 下容器无法直连宿主机浏览器。未启用 Playwright 重型镜像时，
  允许回退到宿主机验证：Google Chrome + playwright-core（安装在 `/tmp` 临时目录，不进仓库、
  不污染宿主项目依赖），命令：`npm run test:e2e:local`。

## 本仓库专属约定

- 项目结构：
  - `extension/`：Chrome 扩展源码（Manifest V3，原生 JS，无构建工具）。
  - `dev/`：Docker 开发环境（compose、Dockerfile、测试脚本）。
  - `tests/`：单元测试（`node --test`，容器内运行）。
- 扩展合规红线（静态校验兜底，见 `dev/scripts/check-compliance.sh`）：
  - 模式二辅助脚本**严禁**调用 `.click()` / `dispatchEvent('click')` 等自动点击。
  - 禁止访问 `document.cookie`、`localStorage`、`sessionStorage`、密码框内容等私有数据。
  - 所有 DOM 读取仅限 `document.body` 公开文本区域。
- 提交前必须跑通：`npm test`（单元测试）+ `dev/scripts/check-compliance.sh`（合规校验）。
