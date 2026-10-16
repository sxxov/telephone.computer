import type { Clock } from "@server/common/platform/clock";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { FetchRequest } from "@server/common/platform/fetch-deadline";
import type { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import { sql } from "kysely";
import { createRelayApp } from "./app";
import {
  createCapabilityVerifier,
  createDoorbellVerifier,
  createRevocationVerifier,
} from "./capability";
import { createDelivery } from "./deliver";
import { createDoorbells } from "./doorbell";
import type { RelayEnv } from "./env";
import {
  DELIVERIES_PER_DESTINATION,
  DELIVERY_DEDUPE_WINDOW_MS,
  DELIVERY_PURGE_LIMIT,
  REGISTRATION_DB_BUSY_TIMEOUT_MS,
  REGISTRATION_DB_REQUEST_TIMEOUT_MS,
  STALE_CLAIM_MS,
} from "./limits";
import { createRegistrations } from "./registrations";
import { createDeviceRoutes } from "./routes/devices";
import { createDoorbellRoutes } from "./routes/doorbells";
import { createPushRoutes } from "./routes/push";
import { createRegistrationRoutes } from "./routes/registrations";
import type { Platform, Senders } from "./sender";
import { startServers } from "./server";
import { openRelayDb, type Connect } from "./store/client";
import { migrateRelayDb } from "./store/migrate";
import { RelayQueries } from "./store/queries";

type RelayDependencies = {
  logger: ReturnType<typeof createLogger>;
  clock: Clock;
  /** libSQL's HTTP transport for a remote registration database. */
  request: FetchRequest;
  senders: Senders;
  connect?: Connect;
};

/** The public routes: device registrations, the API's device revocations and doorbells, and source pushes. */
function mountRoutes(
  app: r<ReturnType<typeof createRelayApp>>,
  env: r<RelayEnv>,
  state: r<{
    queries: RelayQueries;
    platforms: ReadonlySet<Platform>;
    registry: ReturnType<typeof createRegistry>;
  }>,
  dependencies: r<RelayDependencies>,
) {
  const { logger, clock, senders } = dependencies;
  const registrations = createRegistrations({
    queries: state.queries,
    verify: createCapabilityVerifier(env.PUSH_CAPABILITY_PUBLIC_KEY, clock),
    verifyRevocation: createRevocationVerifier(
      env.PUSH_CAPABILITY_PUBLIC_KEY,
      clock,
    ),
    clock,
    logger,
    publicOrigin: env.PUBLIC_ORIGIN,
    platforms: state.platforms,
  });
  app.public.route(
    "/v2/registrations",
    createRegistrationRoutes(registrations, logger),
  );
  app.public.route("/v2/devices", createDeviceRoutes(registrations, logger));
  app.public.route(
    "/v2/doorbells",
    createDoorbellRoutes(
      createDoorbells({
        queries: state.queries,
        senders,
        verify: createDoorbellVerifier(env.PUSH_CAPABILITY_PUBLIC_KEY, clock),
        clock,
        logger,
        registry: state.registry,
      }),
    ),
  );
  app.public.route(
    "/push",
    createPushRoutes(
      createDelivery(state.queries, senders, clock, logger, state.registry),
      logger,
    ),
  );
}

/**
 * Opens and migrates the registration database, then serves registrations
 * and source pushes. Every decision reads the database, so replicas share
 * one remote libSQL database and agree.
 */
export async function startRelay(
  env: r<RelayEnv>,
  dependencies: r<RelayDependencies>,
) {
  const { logger, clock, senders } = dependencies;
  const store = await openRelayDb(
    {
      url: env.REGISTRATION_DB_URL,
      ...(env.REGISTRATION_DB_AUTH_TOKEN === undefined
        ? {}
        : { authToken: env.REGISTRATION_DB_AUTH_TOKEN }),
      busyTimeoutMs: REGISTRATION_DB_BUSY_TIMEOUT_MS,
      requestTimeoutMs: REGISTRATION_DB_REQUEST_TIMEOUT_MS,
      logger,
    },
    dependencies.request,
    dependencies.connect,
  );
  try {
    await migrateRelayDb(store.db);
    const queries = new RelayQueries(store, {
      windowMs: DELIVERY_DEDUPE_WINDOW_MS,
      staleClaimMs: STALE_CLAIM_MS,
      perDestination: DELIVERIES_PER_DESTINATION,
      purgeLimit: DELIVERY_PURGE_LIMIT,
    });
    const registry = createRegistry();
    const app = createRelayApp({
      logger,
      registry,
      ready: async () => {
        await sql`SELECT 1`.execute(store.db);
      },
    });
    const platforms = new Set(Object.keys(senders) as Platform[]);
    mountRoutes(app, env, { queries, platforms, registry }, dependencies);
    const servers = startServers(app, env, logger);
    logger.info("relay.platforms", { count: platforms.size });
    return {
      publicPort: servers.publicPort,
      privatePort: servers.privatePort,
      async shutdown() {
        const results = await Promise.allSettled([
          servers.shutdown(),
          ...Object.values(senders).map((sender) => sender.close()),
        ]);
        await store.close();
        for (const result of results) {
          if (result.status === "rejected")
            throw new AppError("shutdown_failed", { cause: result.reason });
        }
      },
    };
  } catch (error) {
    try {
      await store.close();
    } catch (closeError) {
      logger.error("db.close_failed", errorFields(closeError));
    }
    throw error;
  }
}
