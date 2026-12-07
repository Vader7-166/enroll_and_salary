# Render: one web service = NestJS API + built SPA on the same origin (WEB_STATIC_DIR).
# Build context: repository root (npm workspaces share one package-lock.json).
FROM node:22.16.0-bookworm-slim AS build
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY backend/package.json backend/
COPY frontend/package.json frontend/
# Root postinstall runs `prisma generate`, so the schema must exist before install.
COPY backend/prisma backend/prisma
RUN npm ci --workspace backend --workspace frontend --include-workspace-root
COPY backend backend
COPY frontend frontend
# The demo seed reads the simulation policy, the UI build reads the tokens, the AI assistant reads its corpus.
COPY docs/config docs/config
COPY docs/ai-corpus docs/ai-corpus
RUN npm run build --workspace backend && npm run build --workspace frontend \
 && mkdir -p /app/web && cp -r frontend/dist/. /app/web/ && rm -rf frontend

FROM node:22.16.0-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production HOST=0.0.0.0 WEB_STATIC_DIR=/app/web TZ=Asia/Ho_Chi_Minh
WORKDIR /app
# The Prisma CLI (dev dependency) is kept for `migrate deploy` and the demo seed.
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /app/.local && chown node:node /app/.local
USER node
WORKDIR /app/backend
EXPOSE 10000
CMD ["sh", "-c", "npx prisma migrate deploy && exec node dist/main.js"]
