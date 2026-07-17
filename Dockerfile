# 构建阶段：打包所有游戏 bundle（需要 bash + zip）
FROM node:20-alpine AS builder
RUN apk add --no-cache bash zip
WORKDIR /app
COPY scripts/ scripts/
COPY games-src/ games-src/
COPY web/ web/
RUN bash scripts/build-bundle.sh

# 运行阶段：零依赖 Node 后端 + 静态文件
FROM node:20-alpine
WORKDIR /app
COPY server/ server/
COPY --from=builder /app/web/ web/
# 存档目录挂卷持久化；HOST 必须 0.0.0.0 才能被容器外访问
RUN mkdir -p /data && chown node:node /data
ENV HOST=0.0.0.0 PORT=8342 DATA_DIR=/data
VOLUME /data
EXPOSE 8342
USER node
HEALTHCHECK --interval=30s --timeout=3s \
  CMD wget -qO /dev/null http://127.0.0.1:8342/login.html || exit 1
CMD ["node", "server/index.js"]
