# 开发容器：Node.js + 基础工具（测试 / 获取依赖库）
# 说明：E2E 用 Playwright 容器，见 dev/compose.yaml 的 e2e 服务（profile: e2e）。
FROM node:20-alpine

RUN apk add --no-cache bash curl ca-certificates git

WORKDIR /workspace

CMD ["sh", "-c", "echo '[contextsense-dev] ready. 使用 docker compose exec dev <cmd> 执行命令'; tail -f /dev/null"]
