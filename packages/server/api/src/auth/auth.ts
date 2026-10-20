import { expo } from "@better-auth/expo";
import { kyselyAdapter } from "@better-auth/kysely-adapter";
import type { AuthProvider } from "@common/contracts/http/auth";
import type { ControlDb } from "@server/common/control-db/client";
import { hasProviderAccount } from "@server/common/control-db/queries/account-deletion";
import { errorFields } from "@server/common/platform/errors";
import { uuidv7 } from "@server/common/platform/ids";
import type { createLogger } from "@server/common/platform/logger";
import { betterAuth } from "better-auth";
import { isAPIError } from "better-auth/api";
import { AsyncLocalStorage } from "node:async_hooks";
import { AuthDatabase } from "./database";
import type { IdTokenAudiences, IdTokenVerifier } from "./id-token";

export type AuthSession = {
  userId: string;
  sessionId: string;
  email: string;
  emailVerified: boolean;
};
type AuthConfig = { baseURL: string; secret: string };
// One auth request: its signal bounds the request's database retries and the checks of its identity token.
type RequestScope = { signal: AbortSignal };
type AuthInstance = {
  handler: ReturnType<typeof betterAuth>["handler"];
  api: { getSession: ReturnType<typeof betterAuth>["api"]["getSession"] };
};

// The only paths the app calls (C126): sign in with a provider's identity token, sign out, read the session.
// Better Auth serves many more (account linking, session lists, email changes); none is reachable, so every
// sign-in goes through the checks below and the device model, and the removed password routes answer 404.
const AUTH_PATHS: ReadonlySet<string> = new Set([
  "/api/auth/sign-in/social",
  "/api/auth/sign-out",
  "/api/auth/get-session",
]);

class ControlAuthBoundary {
  readonly #logger: r<ReturnType<typeof createLogger>>;
  readonly #control: ControlDb;
  readonly #verifier: r<IdTokenVerifier>;
  readonly #scopes = new AsyncLocalStorage<RequestScope>();
  // Better Auth checks its schema when it starts, outside any request; only the retry
  // attempts bound those reads.
  readonly #unscoped = new AbortController().signal;
  readonly #database: AuthDatabase;
  readonly #auth: AuthInstance;

  constructor(
    control: ControlDb,
    config: r<AuthConfig>,
    audiences: r<IdTokenAudiences>,
    verifier: r<IdTokenVerifier>,
    logger: r<ReturnType<typeof createLogger>>,
  ) {
    this.#logger = logger;
    this.#control = control;
    this.#verifier = verifier;
    this.#database = new AuthDatabase(
      control,
      () => this.#scopes.getStore()?.signal ?? this.#unscoped,
    );
    this.#auth = this.#createAuth(config, audiences);
  }

  // A provider with no client id is left out, so signing in with it answers 404.
  #providers(audiences: r<IdTokenAudiences>) {
    const verifyFor =
      (provider: AuthProvider) =>
      async (token: string, nonce?: string): Promise<boolean> => {
        // A token without a nonce cannot be told from a replay.
        if (nonce === undefined) return false;
        const checked = await this.#verifier.verify(
          provider,
          token,
          nonce,
          this.#scopes.getStore()?.signal ?? this.#unscoped,
        );
        return checked.kind === "verified";
      };
    return {
      ...(audiences.apple.length === 0
        ? {}
        : {
            apple: {
              clientId: [...audiences.apple],
              verifyIdToken: verifyFor("apple"),
            },
          }),
      ...(audiences.google.length === 0
        ? {}
        : {
            google: {
              clientId: [...audiences.google],
              verifyIdToken: verifyFor("google"),
            },
          }),
    };
  }

  #createAuth(
    config: r<AuthConfig>,
    audiences: r<IdTokenAudiences>,
  ): AuthInstance {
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
      socialProviders: this.#providers(audiences),
      // A provider's verified email links a new provider to the user that already has it, once: the account row
      // records the provider and subject, and the next sign-in finds the user by them.
      account: { accountLinking: { enabled: true } },
    });
  }

  readonly handler = (request: Request): Promise<Response> => {
    if (!AUTH_PATHS.has(new URL(request.url).pathname))
      return Promise.resolve(new Response(null, { status: 404 }));
    const scope: RequestScope = { signal: request.signal };
    return this.#scopes.run(scope, async () => {
      try {
        const response = await this.#auth.handler(request);
        // None of the three paths redirects on success. The library answers a database failure while it looks
        // the user up with a redirect to its error page, which the app would follow to a 404.
        if (response.status < 300 || response.status >= 400) return response;
        await response.body?.cancel();
        this.#logger.error("auth.library", { code: "library_redirect" });
      } catch (error) {
        this.#logger.error("auth.library", {
          ...errorFields(error),
          code: "library_error",
        });
      }
      return new Response(null, {
        status: 500,
        statusText: "Internal Server Error",
      });
    });
  };

  readonly getSession = (headers: Headers, signal: AbortSignal) =>
    this.#scopes.run({ signal }, async () => {
      try {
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
      } catch (error) {
        // A cookie whose session the library cannot keep answers 401: it found the session, then the row was gone
        // when it refreshed it (revoked, or deleted by another request). The person is signed out. Anything else
        // the library throws, including its 500 for an unexpected failure, stays an error.
        if (!isAPIError(error) || error.statusCode !== 401) throw error;
        this.#logger.warn("auth.session_rejected", {
          code: "session_gone",
          status: 401,
        });
        return { session: null, headers: new Headers() };
      }
    });

  /**
   * Whether the identity token is a fresh one of the provider account the user signed in with (P3-16):
   * verified like a sign-in's, with its nonce taken, and its subject one of the user's linked accounts.
   * A refused token answers false; an unreachable provider or database throws.
   */
  readonly confirm = async (
    userId: string,
    provider: AuthProvider,
    token: string,
    nonce: string,
    signal: AbortSignal,
  ): Promise<boolean> => {
    const checked = await this.#verifier.verify(provider, token, nonce, signal);
    if (checked.kind !== "verified") return false;
    return hasProviderAccount(this.#control, userId, provider, checked.subject);
  };
}

export function createControlAuth(
  control: ControlDb,
  config: r<AuthConfig>,
  audiences: r<IdTokenAudiences>,
  verifier: r<IdTokenVerifier>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const auth = new ControlAuthBoundary(
    control,
    config,
    audiences,
    verifier,
    logger,
  );
  return {
    handler: auth.handler,
    getSession: auth.getSession,
    confirm: auth.confirm,
  };
}
export type ControlAuth = ReturnType<typeof createControlAuth>;
