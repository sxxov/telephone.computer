import { queueAfterTransactionHook } from "@better-auth/core/context";
import { expo } from "@better-auth/expo";
import { kyselyAdapter } from "@better-auth/kysely-adapter";
import type { ControlDb } from "@server/common/control-db/client";
import type { ControlSchema } from "@server/common/control-db/schema";
import { AppError, errorFields } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import { betterAuth } from "better-auth";
import { isAPIError } from "better-auth/api";
import type { Transaction } from "kysely";
import { AsyncLocalStorage } from "node:async_hooks";
import { AuthDatabase, type AuthAttempt } from "./database";

export type AuthEmail = {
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
// Inside an auth transaction the job is written on that transaction, and the returned
// callback runs after it commits.
export type EnqueueEmail = (
  email: r<AuthEmail>,
  signal: AbortSignal,
  transaction?: Transaction<ControlSchema>,
) => Promise<(() => void) | void>;
type EmailPayload = { user: { email: string }; url: string };
// One auth request: its signal bounds the request's database retries, and a mail failure
// that Better Auth swallowed fails the request after the response is built.
type RequestScope = {
  signal: AbortSignal;
  failure: { cause: unknown } | null;
};
type AuthInstance = {
  handler: ReturnType<typeof betterAuth>["handler"];
  api: {
    getSession: ReturnType<typeof betterAuth>["api"]["getSession"];
    verifyPassword: ReturnType<typeof betterAuth>["api"]["verifyPassword"];
  };
};

class ControlAuthBoundary {
  readonly #logger: r<ReturnType<typeof createLogger>>;
  readonly #enqueue: r<EnqueueEmail>;
  readonly #scopes = new AsyncLocalStorage<RequestScope>();
  // Better Auth checks its schema when it starts, outside any request; only the retry
  // attempts bound those reads.
  readonly #unscoped = new AbortController().signal;
  readonly #database: AuthDatabase;
  readonly #auth: AuthInstance;

  constructor(
    control: ControlDb,
    config: r<AuthConfig>,
    enqueue: r<EnqueueEmail>,
    logger: r<ReturnType<typeof createLogger>>,
  ) {
    this.#logger = logger;
    this.#enqueue = enqueue;
    this.#database = new AuthDatabase(
      control,
      () => this.#scopes.getStore()?.signal ?? this.#unscoped,
    );
    this.#auth = this.#createAuth(config);
  }

  #createAuth(config: r<AuthConfig>): AuthInstance {
    return betterAuth({
      database: kyselyAdapter(this.#database.db, {
        type: "sqlite",
        transaction: true,
      }),
      baseURL: config.baseURL,
      secret: config.secret,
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

  #scope(): RequestScope {
    const scope = this.#scopes.getStore();
    if (scope === undefined)
      throw new AppError("auth_request_scope_missing", {});
    return scope;
  }

  readonly handler = (request: Request): Promise<Response> => {
    const scope: RequestScope = { signal: request.signal, failure: null };
    return this.#scopes.run(scope, async () => {
      let response: Response;
      try {
        response = await this.#auth.handler(request);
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
      if (scope.failure !== null)
        throw new AppError("auth_email_enqueue_failed", {
          cause: scope.failure.cause,
        });
      return response;
    });
  };

  readonly getSession = (headers: Headers, signal: AbortSignal) =>
    this.#scopes.run({ signal, failure: null }, async () => {
      const result = await this.#auth.api.getSession({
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
    });

  /**
   * Whether `password` is the password of the signed-in user the headers name
   * (P3-15). A wrong password answers false; any other failure throws.
   */
  readonly verifyPassword = (
    headers: Headers,
    password: string,
    signal: AbortSignal,
  ): Promise<boolean> =>
    this.#scopes.run({ signal, failure: null }, async () => {
      try {
        await this.#auth.api.verifyPassword({ headers, body: { password } });
        return true;
      } catch (error) {
        if (isAPIError(error) && error.body?.code === "INVALID_PASSWORD")
          return false;
        throw error;
      }
    });

  // Inside a transaction attempt the job is written on it and commits with the account or not
  // at all; its notification is an after-commit hook, dropped if the attempt rolls back.
  async #send(template: AuthEmail["template"], payload: r<EmailPayload>) {
    const email = { template, to: payload.user.email, url: payload.url };
    const attempt = this.#database.attempt;
    if (attempt === undefined)
      return queueAfterTransactionHook(async () => {
        await this.#enqueueEmail(email);
      });
    const committed = await this.#enqueueEmail(email, attempt);
    if (committed) await queueAfterTransactionHook(async () => committed());
  }

  async #enqueueEmail(email: r<AuthEmail>, attempt?: wr<AuthAttempt>) {
    const scope = this.#scope();
    try {
      return await this.#enqueue(email, scope.signal, attempt?.transaction);
    } catch (cause) {
      scope.failure = { cause };
      if (attempt !== undefined) attempt.failure = { cause };
      throw new AppError("auth_email_enqueue_failed", { cause });
    }
  }
}

export function createControlAuth(
  control: ControlDb,
  config: r<AuthConfig>,
  enqueue: r<EnqueueEmail>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const auth = new ControlAuthBoundary(control, config, enqueue, logger);
  return {
    handler: auth.handler,
    getSession: auth.getSession,
    verifyPassword: auth.verifyPassword,
  };
}
export type ControlAuth = ReturnType<typeof createControlAuth>;
