# 案件管理系统 · 生产容器镜像
# 内置 Node.js 24、LibreOffice Writer 与中文字体，用于 Word/PDF/Excel/图片本地转换预览
FROM node:24-bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    libreoffice-writer \
    fonts-noto-cjk \
    tesseract-ocr \
    tesseract-ocr-chi-sim \
    ca-certificates \
    curl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json vite.config.ts index.html ./
COPY shared ./shared
COPY server ./server
COPY tools ./tools
COPY web ./web

RUN npm run build

# 创建非 root 运行目录
RUN mkdir -p /data/files /backups && chown -R node:node /app /data /backups
USER node

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=47821 \
    DATA_DIR=/data \
    BACKUP_DIR=/backups \
    SOFFICE=/usr/bin/soffice \
    CONVERT_CONCURRENCY=2 \
    DEMO=false

EXPOSE 47821

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT}/api/health" || exit 1

CMD ["npx", "tsx", "server/index.ts"]
