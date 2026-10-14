# One Dockerfile with one target per service (target §11).
# Build the API with: docker build --target api -t telephone-computer-api:local .
# Build the ingest worker with:
#   docker build --target ingest-worker -t telephone-computer-ingest-worker:local .
# Build the notification relay with:
#   docker build --target notification-relay -t telephone-computer-notification-relay:local .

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
COPY packages/server/notification-relay/package.json packages/server/notification-relay/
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

# Install production dependencies for the worker's graph only: the worker,
# @server/common and @common/contracts. The root package depends on every
# server workspace, so the frozen install still needs the API manifest;
# --filter installs none of the API's dependencies, so the Expo peers that the
# api target drops with --omit=peer never enter this install.
FROM base AS ingest-worker-deps
COPY package.json bun.lock ./
COPY patches ./patches
COPY packages/common/contracts/package.json packages/common/contracts/
COPY packages/server/common/package.json packages/server/common/
COPY packages/server/api/package.json packages/server/api/
COPY packages/server/ingest-worker/package.json packages/server/ingest-worker/
COPY packages/server/notification-relay/package.json packages/server/notification-relay/
RUN bun install --frozen-lockfile --production --ignore-scripts --filter @server/ingest-worker

# A worker holds one job's raw content and writes only to SCRATCH_DIR, which it
# empties on every exit (C103). Everything else in the image is read-only to
# `bun`: /app is owned by root, and the base image's writable places (the
# user's home, /tmp, /var/tmp, /run/lock) are taken back.
FROM base AS ingest-worker
RUN chown -R root:root /home/bun \
  && chmod 0755 /home/bun /tmp /var/tmp /run/lock \
  && install -d -o bun -g bun -m 0700 /scratch
COPY --from=ingest-worker-deps /app/node_modules ./node_modules
COPY --from=ingest-worker-deps /app/packages/common/contracts ./packages/common/contracts
COPY --from=ingest-worker-deps /app/packages/server/common ./packages/server/common
COPY --from=ingest-worker-deps /app/packages/server/ingest-worker ./packages/server/ingest-worker
COPY package.json tsconfig.json tsconfig.base.json ./
COPY packages/common/contracts ./packages/common/contracts
COPY packages/server/common ./packages/server/common
COPY packages/server/ingest-worker ./packages/server/ingest-worker
# The machine manager sets the job's environment; scratch is the image's own
# path, and temporary files land there too. The base image already sets
# BUN_RUNTIME_TRANSPILER_CACHE_PATH=0, so Bun writes no transpiler cache.
ENV SCRATCH_DIR=/scratch \
  TMPDIR=/scratch
USER bun
# The job port the machine manager passes as PORT (WORKER_JOB_PORT).
EXPOSE 8080
CMD ["bun", "packages/server/ingest-worker/src/main.ts"]

# Install production dependencies for the relay's graph only: the relay,
# @server/common and @common/contracts, as for the worker.
FROM base AS notification-relay-deps
COPY package.json bun.lock ./
COPY patches ./patches
COPY packages/common/contracts/package.json packages/common/contracts/
COPY packages/server/common/package.json packages/server/common/
COPY packages/server/api/package.json packages/server/api/
COPY packages/server/ingest-worker/package.json packages/server/ingest-worker/
COPY packages/server/notification-relay/package.json packages/server/notification-relay/
RUN bun install --frozen-lockfile --production --ignore-scripts --filter @server/notification-relay

# The relay holds push registrations and push-only credentials; payloads stay
# in request memory and nothing is written but its registration database.
FROM base AS notification-relay
COPY --from=notification-relay-deps /app/node_modules ./node_modules
COPY --from=notification-relay-deps /app/packages/common/contracts ./packages/common/contracts
COPY --from=notification-relay-deps /app/packages/server/common ./packages/server/common
COPY --from=notification-relay-deps /app/packages/server/notification-relay ./packages/server/notification-relay
COPY package.json tsconfig.json tsconfig.base.json ./
COPY packages/common/contracts ./packages/common/contracts
COPY packages/server/common ./packages/server/common
COPY packages/server/notification-relay ./packages/server/notification-relay
USER bun
EXPOSE 8080 8081
CMD ["bun", "packages/server/notification-relay/src/main.ts"]
