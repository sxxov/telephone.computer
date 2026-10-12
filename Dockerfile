# One Dockerfile with one target per service (target §11).
# Build the API with: docker build --target api -t telephone-computer-api:local .

# oven/bun:1.4.2 (matches packageManager), pinned to its multi-arch index digest.
FROM oven/bun:1.4.2@sha256:9114c058aeae42162ee16dd5084b95fe9473970bb6bcb5b232ab1630f0546895 AS base
WORKDIR /app

# Install production dependencies for the server workspaces only. Workspaces
# that are not copied here (the Expo messenger and legacy/) are skipped, and
# the frozen lockfile is still checked. --omit=peer drops the optional Expo
# and React Native peers that @better-auth/expo declares for its client half.
FROM base AS api-deps
COPY package.json bun.lock ./
COPY patches ./patches
COPY packages/common/contracts/package.json packages/common/contracts/
COPY packages/server/common/package.json packages/server/common/
COPY packages/server/api/package.json packages/server/api/
# The root package depends on every server workspace, so a pruned install keeps their manifests.
COPY packages/server/ingest-worker/package.json packages/server/ingest-worker/
RUN bun install --frozen-lockfile --production --ignore-scripts --omit=peer

FROM base AS api
COPY --from=api-deps /app/node_modules ./node_modules
COPY --from=api-deps /app/packages ./packages
COPY package.json tsconfig.json tsconfig.base.json ./
COPY packages/common/contracts ./packages/common/contracts
COPY packages/server/common ./packages/server/common
COPY packages/server/api ./packages/server/api
USER bun
EXPOSE 8080 8081
CMD ["bun", "packages/server/api/src/main.ts"]
