# Background worker for Railway (ADR-004). Build context: the repository root.
#   docker build -f apps/worker/Dockerfile -t stockai-worker .
# Tesseract runs as WebAssembly and its Vietnamese model comes from an npm package, so no system package is needed
# and nothing is downloaded at run time.
FROM node:22-bookworm-slim AS build
WORKDIR /repo
ENV CI=true
RUN npm install --global pnpm@10.34.10
COPY . .
# --ignore-scripts: only the Prisma client is generated, explicitly; it needs no database
RUN pnpm install --frozen-lockfile --ignore-scripts --filter @stockai/worker...
RUN pnpm --filter @stockai/db generate
RUN pnpm rebuild esbuild && pnpm --filter @stockai/worker build
# a folder with the bundle and its four runtime packages only
RUN pnpm --filter @stockai/worker deploy --legacy --prod --ignore-scripts /out

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=root:root /out/package.json ./package.json
COPY --from=build --chown=root:root /out/node_modules ./node_modules
COPY --from=build --chown=root:root /repo/apps/worker/dist ./dist
# the code is read-only for the user that runs it
USER node
# node is PID 1 and handles SIGTERM itself; a package manager in between would swallow it
CMD ["node", "--enable-source-maps", "dist/index.mjs"]
