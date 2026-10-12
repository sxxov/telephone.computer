import { queueAfterTransactionHook } from "@better-auth/core/context";
import { expo } from "@better-auth/expo";
import { kyselyAdapter } from "@better-auth/kysely-adapter";
import type { ControlDb } from "@server/common/control-db/client";
import type { ControlSchema } from "@server/common/control-db/schema";
import { AppError, errorFields } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import { betterAuth } from "better-auth";
import type { Kysely } from "kysely";
import { AsyncLocalStorage } from "node:async_hooks";

type AuthEmail = {
  template: "verify_email" | "reset_password";
  to: string;
  url: string;
};
export type AuthSession = {
  userId: string;
  sessionId: string;
  email: string;
  emailVerified: boolean;
};
type AuthConfig = { baseURL: string; secret: string };
type EnqueueEmail = (email: r<AuthEmail>, signal: AbortSignal) => Promise<void>;
type EmailPayload = { user: { email: string }; url: string };
type RequestDiagnostic = {
  signal: AbortSignal;
  failure: { cause: unknown } | null;
};
type AuthInstance = {
  handler: ReturnType<typeof betterAuth>["handler"];
  api: { getSession: ReturnType<typeof betterAuth>["api"]["getSession"] };
};

class ControlAuthBoundary {
  readonly #control: ControlDb;
  readonly #config: r<AuthConfig>;
  readonly #logger: r<ReturnType<typeof createLogger>>;
  #db: Kysely<ControlSchema>;
  #auth: AuthInstance;
  readonly #diagnostics = new AsyncLocalStorage<RequestDiagnostic>();
  readonly #enqueue: r<EnqueueEmail>;

  constructor(
    control: ControlDb,
    config: r<AuthConfig>,
    enqueue: r<EnqueueEmail>,
    logger: r<ReturnType<typeof createLogger>>,
  ) {
    this.#control = control;
    this.#config = config;
    this.#logger = logger;
    this.#enqueue = enqueue;
    this.#db = control.db;
    this.#auth = this.#createAuth(this.#db);
  }

  #createAuth(db: Kysely<ControlSchema>) {
    return betterAuth({
      database: kyselyAdapter(db, { type: "sqlite", transaction: true }),
      baseURL: this.#config.baseURL,
      secret: this.#config.secret,
      trustedOrigins: ["telephone-computer://"],
      plugins: [expo()],
      advanced: { database: { generateId: uuidv7 } },
      logger: {
        log: (level) =>
          this.#logger[level]("auth.library", { code: "library_log" }),
      },
      onAPIError: { throw: true },
      emailVerification: {
        sendOnSignUp: true,
        sendOnSignIn: true,
        sendVerificationEmail: (payload: r<EmailPayload>) =>
          this.#send("verify_email", payload),
      },
      emailAndPassword: {
        enabled: true,
        requireEmailVerification: true,
        revokeSessionsOnPasswordReset: true,
        sendResetPassword: (payload: r<EmailPayload>) =>
          this.#send("reset_password", payload),
      },
    });
  }

  #currentAuth(): AuthInstance {
    const db = this.#control.db;
    if (db !== this.#db) {
      const auth = this.#createAuth(db);
      this.#auth = auth;
      this.#db = db;
      this.#logger.info("auth.database_refreshed", {});
    }
    return this.#auth;
  }

  readonly handler = (request: Request): Promise<Response> => {
    const handler = this.#currentAuth().handler;
    const diagnostic: RequestDiagnostic = {
      signal: request.signal,
      failure: null,
    };
    return this.#diagnostics.run(diagnostic, async () => {
      let response: Response;
      try {
        response = await handler(request);
      } catch (error) {
        this.#logger.error("auth.library", {
          ...errorFields(error),
          code: "library_error",
        });
        response = new Response(null, {
          status: 500,
          statusText: "Internal Server Error",
        });
      }
      if (diagnostic.failure !== null)
        throw new AppError("auth_email_enqueue_failed", {
          cause: diagnostic.failure.cause,
        });
      return response;
    });
  };

  readonly getSession = async (headers: Headers) => {
    const result = await this.#currentAuth().api.getSession({
      headers,
      returnHeaders: true,
    });
    const session: AuthSession | null =
      result.response === null
        ? null
        : {
            userId: result.response.user.id,
            sessionId: result.response.session.id,
            email: result.response.user.email,
            emailVerified: result.response.user.emailVerified,
          };
    return { session, headers: result.headers };
  };

  #send(template: AuthEmail["template"], payload: r<EmailPayload>) {
    return queueAfterTransactionHook(async () => {
      const diagnostic = this.#diagnostics.getStore();
      if (diagnostic === undefined)
        throw new AppError("auth_request_scope_missing", {});
      try {
        await this.#enqueue(
          { template, to: payload.user.email, url: payload.url },
          diagnostic.signal,
        );
      } catch (cause) {
        diagnostic.failure = { cause };
        throw new AppError("auth_email_enqueue_failed", { cause });
      }
    });
  }
}

export function createControlAuth(
  control: ControlDb,
  config: r<AuthConfig>,
  enqueue: r<EnqueueEmail>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const auth = new ControlAuthBoundary(control, config, enqueue, logger);
  return { handler: auth.handler, getSession: auth.getSession };
}
export type ControlAuth = ReturnType<typeof createControlAuth>;
