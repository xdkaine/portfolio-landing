# ─── Stage 1: Dependencies ─────────────────────────────
FROM node:26-alpine3.24 AS deps
WORKDIR /app

COPY package.json package-lock.json .npmrc ./
COPY tooling/next-root-glob ./tooling/next-root-glob
RUN npm ci --ignore-scripts

# ─── Stage 2: Generate Prisma Client ──────────────────
FROM deps AS prisma
COPY prisma ./prisma
COPY prisma.config.ts ./

RUN npx prisma generate

# ─── Stage 3: Build ───────────────────────────────────
# The regular build regenerates Prisma from the checked-in schema.
# Branch directly from deps so only the migration and db-setup targets need prisma.
FROM deps AS builder
COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

ARG NEXT_PUBLIC_SITE_URL
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL

ARG NEXT_PUBLIC_TURNSTILE_SITE_KEY
ENV NEXT_PUBLIC_TURNSTILE_SITE_KEY=$NEXT_PUBLIC_TURNSTILE_SITE_KEY

ARG DATABASE_URL=postgresql://dummy:dummy@localhost:5432/dummy
ENV DATABASE_URL=$DATABASE_URL

ARG APP_REVISION=local
ENV APP_REVISION=$APP_REVISION

RUN npm run build

# ─── Stage 4: Migration Tooling ───────────────────────
# Keep only the CLI and its config loader in the migration image. Reuse
# npm's cache and the musl engine fetched by Prisma for this exact lockfile.
FROM prisma AS migration-deps
WORKDIR /migration
RUN node -e 'const fs = require("node:fs"), p = require("/app/package.json"); \
    const {name, version, overrides} = p; \
    delete overrides["@next/eslint-plugin-next"]; \
    const dependencies = {prisma: p.devDependencies.prisma, dotenv: p.dependencies.dotenv}; \
    fs.writeFileSync("package.json", JSON.stringify({name, version, private: true, dependencies, overrides}));' \
    && cp /app/package-lock.json . \
    && npm ci --offline --ignore-scripts --no-audit --no-fund \
    && cp /app/node_modules/@prisma/engines/schema-engine-linux-* node_modules/@prisma/engines/ \
    && test -x node_modules/.bin/prisma \
    && test ! -e node_modules/next \
    && test ! -e node_modules/playwright

FROM node:26-alpine3.24 AS migrate
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1
ENV NODE_ENV=production

RUN addgroup -S -g 1001 nodejs && \
    adduser -S -u 1001 -G nodejs nextjs

COPY --from=migration-deps --chown=nextjs:nodejs /migration/node_modules ./node_modules
COPY --from=prisma --chown=nextjs:nodejs /app/src/generated ./src/generated
COPY --from=deps --chown=nextjs:nodejs /app/tooling/next-root-glob ./tooling/next-root-glob
COPY --chown=nextjs:nodejs package.json package-lock.json ./
COPY --chown=nextjs:nodejs prisma ./prisma
COPY --chown=nextjs:nodejs prisma.config.ts ./

USER nextjs
ENTRYPOINT []
CMD ["./node_modules/.bin/prisma", "migrate", "deploy"]

# ─── Stage 5: Production Web Runtime ──────────────────
# Keep npm and its dependencies in the build stages. Match the builder's Alpine release.
FROM alpine:3.24 AS runner
COPY --from=builder /usr/local/bin/node /usr/local/bin/node
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1   
ENV NODE_ENV=production

ARG APP_REVISION=local
ENV APP_REVISION=$APP_REVISION

RUN apk add --no-cache libstdc++ libatomic && \
    addgroup -S -g 1001 nodejs && \
    adduser -S -u 1001 -G nodejs nextjs && \
    mkdir -p /app/uploads/projects /app/uploads/posts && \
    chown -R nextjs:nodejs /app/uploads

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --chown=nextjs:nodejs runtime-config.mjs ./runtime-config.mjs
COPY --chown=nextjs:nodejs scripts/start-server.mjs ./scripts/start-server.mjs

EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
ENV PROJECT_IMAGE_UPLOAD_DIR=/app/uploads/projects
ENV POST_IMAGE_UPLOAD_DIR=/app/uploads/posts

USER nextjs
RUN node --version && ! command -v npm && test ! -e /usr/local/lib/node_modules/npm
ENTRYPOINT []
CMD ["node", "scripts/start-server.mjs"]
