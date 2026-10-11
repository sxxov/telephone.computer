import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import type { Clock } from "@server/common/platform/clock";
import { AppError, errorFields } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import { sql } from "kysely";
import { createApp } from "./app";
import { actorContext } from "./auth/actor";
import { createControlAuth, type ControlAuth } from "./auth/auth";
import type { Env } from "./env";
import { createSendEmailHandler } from "./jobs/send-email";
import type { MailSender } from "./mail/smtp";
import { GROUP_INVITATION_TTL_MS } from "./limits";
import { createGroupsRoutes } from "./routes/groups";
import { createMeRoutes } from "./routes/me";
import {
  createControlRuntime,
  type ControlRuntimePolicy,
} from "./schedulers/control-runtime";
import type { startJobTicks } from "./schedulers/ticks";
import type { startServers } from "./server";

class ApiRuntime {
  readonly #db: ControlDb;
  readonly #stopJobs: r<() => Promise<void>>;
  readonly #stopServers: r<() => Promise<void>>;

  constructor(
    db: ControlDb,
    stopJobs: r<() => Promise<void>>,
    stopServers: r<() => Promise<void>>,
  ) {
    this.#db = db;
    this.#stopJobs = stopJobs;
    this.#stopServers = stopServers;
  }

  async shutdown(): Promise<void> {
    const results = await Promise.allSettled([
      this.#stopServers(),
      this.#stopJobs(),
    ]);
    try {
      for (const result of results) {
        if (result.status === "rejected")
          throw new AppError("shutdown_failed", { cause: result.reason });
      }
    } finally {
      await this.#db.close();
    }
  }
}

function createAuthenticatedApp(
  env: r<Env>,
  logger: r<ReturnType<typeof createLogger>>,
  registry: ReturnType<typeof createRegistry>,
  db: ControlDb,
  auth: Readonly<ControlAuth>,
  clock: Clock,
) {
  const app = createApp({
    env,
    logger,
    registry,
    readinessChecks: [
      {
        name: "control_db",
        run: async (signal: AbortSignal) => {
          signal.throwIfAborted();
          await sql`SELECT 1`.execute(db.db);
          signal.throwIfAborted();
        },
      },
    ],
  });
  app.public.all("/api/auth/*", (context) => auth.handler(context.req.raw));
  app.public.use("/v2/*", actorContext(auth.getSession));
  app.public.route("/v2", createMeRoutes());
  app.public.route(
    "/v2/groups",
    createGroupsRoutes(db, clock, logger, {
      invitationTtlMs: GROUP_INVITATION_TTL_MS,
    }),
  );
  return app;
}

export async function startApi(
  env: r<Env>,
  logger: r<ReturnType<typeof createLogger>>,
  sendMail: r<MailSender>,
  clock: Clock,
  startTicks: r<typeof startJobTicks>,
  listen: r<typeof startServers>,
  policy: r<ControlRuntimePolicy>,
) {
  const db = await openControlDb({
    url: env.CONTROL_DB_URL,
    ...(env.CONTROL_DB_AUTH_TOKEN === undefined
      ? {}
      : { authToken: env.CONTROL_DB_AUTH_TOKEN }),
    logger,
  });
  let control: ReturnType<typeof createControlRuntime> | undefined;
  try {
    const registry = createRegistry();
    control = createControlRuntime(
      db,
      clock,
      startTicks,
      policy,
      logger,
      registry,
    );
    const jobs = control.jobs;
    const auth = createControlAuth(
      db.db,
      { baseURL: env.AUTH_BASE_URL, secret: env.AUTH_SECRET },
      async (email, signal) => {
        const result = await jobs.enqueue(
          {
            kind: "send_email",
            idempotencyKey: uuidv7(),
            priority: 0,
            payload: email,
          },
          signal,
        );
        if (result.kind === "capacity_exhausted")
          throw new AppError("email_queue_full", {});
      },
      logger,
    );
    const app = createAuthenticatedApp(env, logger, registry, db, auth, clock);
    control.start(new Map([["send_email", createSendEmailHandler(sendMail)]]));
    const servers = listen(app, env);
    return new ApiRuntime(db, control.stop.bind(control), servers.shutdown);
  } catch (error) {
    const results = await Promise.allSettled([control?.stop()]);
    for (const result of results) {
      if (result.status === "rejected")
        logger.error("api.shutdown_failed", errorFields(result.reason));
    }
    try {
      await db.close();
    } catch (closeError) {
      logger.error("api.shutdown_failed", errorFields(closeError));
    }
    throw error;
  }
}
