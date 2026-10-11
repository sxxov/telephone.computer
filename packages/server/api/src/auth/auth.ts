import { queueAfterTransactionHook } from "@better-auth/core/context";
import { expo } from "@better-auth/expo";
import { kyselyAdapter } from "@better-auth/kysely-adapter";
import type { ControlSchema } from "@server/common/control-db/schema";
import { AppError } from "@server/common/platform/errors";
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

class ControlAuthBoundary {
  readonly #handler: ReturnType<typeof betterAuth>["handler"];
  readonly #getSession: ReturnType<typeof betterAuth>["api"]["getSession"];
  readonly #diagnostics = new AsyncLocalStorage<RequestDiagnostic>();
  readonly #enqueue: r<EnqueueEmail>;

  constructor(
    db: Kysely<ControlSchema>,
    config: r<AuthConfig>,
    enqueue: r<EnqueueEmail>,
    logger: r<ReturnType<typeof createLogger>>,
  ) {
    this.#enqueue = enqueue;
    const auth = betterAuth({
      database: kyselyAdapter(db, { type: "sqlite", transaction: true }),
      baseURL: config.baseURL,
      secret: config.secret,
      trustedOrigins: ["telephone-computer://"],
      plugins: [expo()],
      advanced: { database: { generateId: uuidv7 } },
      logger: {
        log: (level) => logger[level]("auth.library", { code: "library_log" }),
      },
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
    this.#handler = auth.handler;
    this.#getSession = auth.api.getSession;
  }

  readonly handler = (request: Request): Promise<Response> => {
    const diagnostic: RequestDiagnostic = {
      signal: request.signal,
      failure: null,
    };
    return this.#diagnostics.run(diagnostic, async () => {
      const response = await this.#handler(request);
      if (diagnostic.failure !== null)
        throw new AppError("auth_email_enqueue_failed", {
          cause: diagnostic.failure.cause,
        });
      return response;
    });
  };

  readonly getSession = async (headers: Headers) => {
    const result = await this.#getSession({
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
  db: Kysely<ControlSchema>,
  config: r<AuthConfig>,
  enqueue: r<EnqueueEmail>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const auth = new ControlAuthBoundary(db, config, enqueue, logger);
  return { handler: auth.handler, getSession: auth.getSession };
}
export type ControlAuth = ReturnType<typeof createControlAuth>;
