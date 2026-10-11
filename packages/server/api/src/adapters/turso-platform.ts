import type { Clock } from "@server/common/platform/clock";
import { AppError, errorFields } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import type { TenantAccess } from "@server/common/tenant-db/provider";
import type { TursoPlatform } from "@server/common/tenant-db/turso-provider";
import { type } from "arktype";
import { TURSO_NAME_MAX_LENGTH } from "../limits";

export const TURSO_PLATFORM_API_URL = "https://api.turso.tech/v1/";

type Configuration = {
  organization: string;
  group: string;
  managementToken: string;
};
type Policy = { requestTimeoutMs: number; tokenTtlMinutes: number };
type PlatformRequest = (request: Request) => Promise<Response>;
type Operation = "inspect" | "create" | "mint" | "delete";

const DatabaseName = type("string > 0").atMostLength(TURSO_NAME_MAX_LENGTH);
const Hostname = type("string > 0").narrow((value) => {
  const url = new URL(`libsql://${value}`);
  return (
    url.host === value &&
    url.username === "" &&
    url.password === "" &&
    url.port === "" &&
    url.pathname === "" &&
    url.search === "" &&
    url.hash === ""
  );
});
const Database = type({ DbId: "string > 0", Hostname, Name: DatabaseName });
const CreatedDatabase = type({ database: Database });
const RetrievedDatabase = type({
  database: Database.and({ group: "string > 0" }),
});
const MintedToken = type({ jwt: "string > 0" });

class TursoPlatformClient implements TursoPlatform {
  readonly #base: URL;
  readonly #config: r<Configuration>;
  readonly #request: r<PlatformRequest>;
  readonly #clock: Clock;
  readonly #policy: r<Policy>;
  readonly #logger: r<ReturnType<typeof createLogger>>;

  constructor(
    base: URL,
    config: r<Configuration>,
    request: r<PlatformRequest>,
    clock: Clock,
    policy: r<Policy>,
    logger: r<ReturnType<typeof createLogger>>,
  ) {
    for (const value of [policy.requestTimeoutMs, policy.tokenTtlMinutes]) {
      if (!Number.isSafeInteger(value) || value < 1)
        throw new RangeError("Turso durations must be positive safe integers");
    }
    this.#base = new URL(
      `organizations/${encodeURIComponent(config.organization)}/databases`,
      base,
    );
    this.#config = config;
    this.#request = request;
    this.#clock = clock;
    this.#policy = policy;
    this.#logger = logger;
  }

  async #operation<T>(
    kind: Operation,
    signal: AbortSignal,
    work: r<(signal: AbortSignal) => Promise<T>>,
  ): Promise<T> {
    const started = this.#clock.now();
    try {
      signal.throwIfAborted();
      const result = await work(
        AbortSignal.any([
          signal,
          AbortSignal.timeout(this.#policy.requestTimeoutMs),
        ]),
      );
      this.#logger.info("turso.platform", {
        kind,
        durationMs: this.#clock.now() - started,
      });
      return result;
    } catch (error) {
      this.#logger.error("turso.platform_failed", {
        kind,
        ...errorFields(error),
      });
      throw new AppError("turso_platform_failed", { cause: error });
    }
  }

  async #response(
    kind: Operation,
    url: URL,
    method: string,
    signal: AbortSignal,
    body?: r<{ name: string; group: string }>,
  ): Promise<Response> {
    const response = await this.#request(
      new Request(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.#config.managementToken}`,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        redirect: "error",
        cache: "no-store",
        signal,
      }),
    );
    this.#logger.info("turso.response", { kind, status: response.status });
    if (response.status !== 200) await response.body?.cancel();
    return response;
  }

  inspect(
    name: string,
    signal: AbortSignal,
  ): ReturnType<TursoPlatform["inspect"]> {
    return this.#operation("inspect", signal, async (deadline) => {
      const response = await this.#response(
        "inspect",
        new URL(`${this.#base}/${encodeURIComponent(name)}`),
        "GET",
        deadline,
      );
      if (response.status === 404) return { kind: "missing" as const };
      if (response.status !== 200)
        throw new AppError("turso_inspect_http_error", {});
      const parsed = RetrievedDatabase.assert(await response.json()).database;
      if (parsed.Name !== name)
        throw new AppError("turso_database_name_mismatch", {});
      return {
        kind: "found" as const,
        database: {
          id: parsed.DbId,
          hostname: parsed.Hostname,
          name: parsed.Name,
          group: parsed.group,
        },
      };
    });
  }

  create(
    name: string,
    signal: AbortSignal,
  ): ReturnType<TursoPlatform["create"]> {
    return this.#operation("create", signal, async (deadline) => {
      const response = await this.#response(
        "create",
        this.#base,
        "POST",
        deadline,
        { name, group: this.#config.group },
      );
      if (response.status === 409) return { kind: "already_exists" as const };
      if (response.status !== 200)
        throw new AppError("turso_create_http_error", {});
      const parsed = CreatedDatabase.assert(await response.json()).database;
      if (parsed.Name !== name)
        throw new AppError("turso_database_name_mismatch", {});
      return {
        kind: "created" as const,
        database: {
          id: parsed.DbId,
          hostname: parsed.Hostname,
          name: parsed.Name,
          group: this.#config.group,
        },
      };
    });
  }

  mint(
    name: string,
    access: TenantAccess,
    signal: AbortSignal,
  ): ReturnType<TursoPlatform["mint"]> {
    return this.#operation("mint", signal, async (deadline) => {
      // Starting before the request conservatively bounds the requested token lifetime.
      const expiresAt =
        Math.floor(this.#clock.now() / 1000) * 1000 +
        this.#policy.tokenTtlMinutes * 60000;
      if (!Number.isSafeInteger(expiresAt))
        throw new RangeError("Invalid Turso token expiry");
      const url = new URL(
        `${this.#base}/${encodeURIComponent(name)}/auth/tokens`,
      );
      url.searchParams.set("expiration", `${this.#policy.tokenTtlMinutes}m`);
      url.searchParams.set(
        "authorization",
        access === "read" ? "read-only" : "full-access",
      );
      const response = await this.#response("mint", url, "POST", deadline);
      if (response.status !== 200)
        throw new AppError("turso_mint_http_error", {});
      const parsed = MintedToken.assert(await response.json());
      return { authToken: parsed.jwt, expiresAt };
    });
  }

  delete(
    name: string,
    signal: AbortSignal,
  ): ReturnType<TursoPlatform["delete"]> {
    return this.#operation("delete", signal, async (deadline) => {
      const response = await this.#response(
        "delete",
        new URL(`${this.#base}/${encodeURIComponent(name)}`),
        "DELETE",
        deadline,
      );
      if (response.status === 404) return { kind: "missing" as const };
      if (response.status !== 200)
        throw new AppError("turso_delete_http_error", {});
      await response.body?.cancel();
      return { kind: "deleted" as const };
    });
  }
}

export function createTursoPlatform(
  baseURL: URL,
  config: r<Configuration>,
  request: r<PlatformRequest>,
  clock: Clock,
  policy: r<Policy>,
  logger: r<ReturnType<typeof createLogger>>,
): r<TursoPlatform> {
  return new TursoPlatformClient(
    baseURL,
    config,
    request,
    clock,
    policy,
    logger,
  );
}
