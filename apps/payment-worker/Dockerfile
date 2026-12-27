# Payment worker for Railway (ADR-006). A service of its own, apart from OCR and forecasts. Build context: the repository root.
#   docker build -f apps/payment-worker/Dockerfile -t stockai-payments .
FROM node:22-bookworm-slim AS build
WORKDIR /repo
ENV CI=true
RUN npm install --global pnpm@10.34.10
COPY . .
# --ignore-scripts: only the Prisma client is generated, explicitly; it needs no database
RUN pnpm install --frozen-lockfile --ignore-scripts --filter @stockai/payment-worker...
RUN pnpm --filter @stockai/db generate
RUN pnpm rebuild esbuild && pnpm --filter @stockai/payment-worker build

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=root:root /repo/apps/payment-worker/dist ./dist
# the code is read-only for the user that runs it
USER node
# node is PID 1 and handles SIGTERM itself; a package manager in between would swallow it
CMD ["node", "--enable-source-maps", "dist/index.mjs"]
