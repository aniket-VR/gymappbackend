# syntax=docker/dockerfile:1.7
#
# GymConnect API image. One image, three uses (see deploy/docker-compose.prod.yml):
#   runtime (default target)  node dist/server.js   - the API
#                             node dist/worker.js   - the background worker (same image)
#   migrate                   prisma migrate deploy, then create/update the API's database role
#
# Build:  docker build -t gymconnect-api .            (runtime)
#         docker build -t gymconnect-migrate --target migrate .

ARG NODE_IMAGE=node:22-bookworm-slim

# ----- 1. All dependencies (build tools, Prisma CLI) -------------------------------------------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
ENV CI=true
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
# postinstall runs `prisma generate` (no database needed).
RUN npm ci --no-audit --no-fund

# ----- 2. Compile ------------------------------------------------------------------------------
FROM deps AS build
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# ----- 3. Production dependencies only ---------------------------------------------------------
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
COPY package.json package-lock.json ./
# Scripts are skipped: the Prisma client is already compiled into dist/, and bcrypt loads its
# bundled prebuilt binary at runtime.
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force

# ----- 4. Migrations (one-shot job, owner role) ------------------------------------------------
FROM deps AS migrate
# src/ for the admin tool (scripts/create-admin.ts); the generated client comes from deps.
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
ENV NODE_ENV=production
USER node
# MIGRATION_DATABASE_URL (owner role) and DATABASE_URL (the API role to create) come from the
# environment. Both steps are idempotent.
CMD ["sh", "-c", "npx prisma migrate deploy && npx tsx scripts/create-app-db-user.ts"]

# ----- 5. Runtime (API and worker) -------------------------------------------------------------
FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    PORT=4000 \
    NODE_OPTIONS=--enable-source-maps
COPY --from=prod-deps --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
# The readiness probe compares these folder names with the database's migration history.
COPY --chown=node:node prisma/migrations ./prisma/migrations
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/v1/health/live').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "dist/server.js"]
