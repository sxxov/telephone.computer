import { AppError, errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { retry } from "@server/common/platform/retry";
import { ArkErrors, type } from "arktype";
import {
  MVCC_REMOTE_PLATFORM_REQUEST_TIMEOUT_MS,
  MVCC_REMOTE_PLATFORM_RETRY_ATTEMPTS,
  MVCC_REMOTE_PLATFORM_RETRY_BASE_MS,
  MVCC_REMOTE_PLATFORM_RETRY_MAX_MS,
  MVCC_REMOTE_TOKEN_TTL_MINUTES,
} from "./limits";
import type { RemoteEnv } from "./remote-env";

export type RemoteEngine = "libsql_remote" | "turso_mvcc_remote";
export type RemoteRequest = (request: Request) => Promise<Response>;
type Identity = { id: string; name: string; url: string };
type InspectedIdentity = {
  id: string;
  name: string;
  engine: RemoteEngine | "unknown";
};
export interface RemotePlatform {
  inspect(
    name: string,
    signal: AbortSignal,
  ): Promise<
    { kind: "found"; database: InspectedIdentity } | { kind: "missing" }
  >;
  create(
    name: string,
    engine: RemoteEngine,
    signal: AbortSignal,
  ): Promise<{ kind: "created"; database: Identity } | { kind: "collision" }>;
  mint(name: string, signal: AbortSignal): Promise<string>;
  delete(name: string, signal: AbortSignal): Promise<void>;
}

const Hostname = type("string > 0").narrow((value) => {
  const url = new URL(`https://${value}`);
  return (
    url.host === value &&
    url.username === "" &&
    url.password === "" &&
    url.port === "" &&
    url.pathname === "/" &&
    url.search === "" &&
    url.hash === ""
  );
});
const LegacyIdentity = type({
  DbId: "string > 0",
  Name: "string > 0",
  Hostname,
  "dbId?": "never",
  "name?": "never",
  "hostname?": "never",
});
const Created = type({
  database: LegacyIdentity.and({ "group?": "string > 0" }),
});
const Retrieved = type({
  database: type({
    DbId: "string > 0",
    Name: "string > 0",
    "dbId?": "never",
    "name?": "never",
    group: "string > 0",
    "database_type?": "unknown",
  }),
});
const Token = type({ jwt: "string > 0" });

export class RemoteCreateError extends AppError {
  readonly status: number | null;
  constructor(status: number | null, cause: unknown) {
    super("spike_platform_create_failed", { cause });
    this.status = status;
  }
}

class RetryableStatus extends AppError {
  constructor() {
    super("spike_platform_transient_status", {});
  }
}

class PlatformClient implements RemotePlatform {
  readonly #env: r<RemoteEnv>;
  readonly #request: r<RemoteRequest>;
  readonly #logger = createLogger({ service: "mvcc-spike" });
  readonly #v1: string;

  constructor(env: r<RemoteEnv>, request: r<RemoteRequest>) {
    this.#env = env;
    this.#request = request;
    const organization = encodeURIComponent(env.TURSO_ORGANIZATION);
    this.#v1 = `https://api.turso.tech/v1/organizations/${organization}`;
  }

  async #response(
    url: URL,
    method: "GET" | "POST" | "DELETE",
    signal: AbortSignal,
    body?: r<Record<string, string | boolean>>,
  ): Promise<Response> {
    const invoke = async () => {
      const response = await this.#request(
        new Request(url, {
          method,
          headers: {
            Authorization: `Bearer ${this.#env.TURSO_GROUP_API_TOKEN}`,
            ...(body === undefined
              ? {}
              : { "Content-Type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.any([
            signal,
            AbortSignal.timeout(MVCC_REMOTE_PLATFORM_REQUEST_TIMEOUT_MS),
          ]),
        }),
      );
      this.#logger.info("spike.platform_response", {
        method,
        status: response.status,
      });
      if (response.status !== 200) await response.body?.cancel();
      if (
        method !== "POST" &&
        (response.status === 429 || response.status >= 500)
      )
        throw new RetryableStatus();
      return response;
    };
    try {
      return method === "POST"
        ? await invoke()
        : await retry(invoke, {
            attempts: MVCC_REMOTE_PLATFORM_RETRY_ATTEMPTS,
            baseMs: MVCC_REMOTE_PLATFORM_RETRY_BASE_MS,
            maxMs: MVCC_REMOTE_PLATFORM_RETRY_MAX_MS,
            isRetryable: (error) => error instanceof RetryableStatus,
            signal,
          });
    } catch (error) {
      this.#logger.error("spike.platform_failed", {
        method,
        ...errorFields(error),
      });
      throw new AppError("spike_platform_request_failed", { cause: error });
    }
  }

  async inspect(
    name: string,
    signal: AbortSignal,
  ): ReturnType<RemotePlatform["inspect"]> {
    const response = await this.#response(
      new URL(`${this.#v1}/databases/${encodeURIComponent(name)}`),
      "GET",
      signal,
    );
    if (response.status === 404) return { kind: "missing" };
    if (response.status !== 200)
      throw new AppError("spike_platform_inspect_failed", {});
    const parsed = Retrieved(await response.json());
    if (parsed instanceof ArkErrors)
      throw new AppError("spike_platform_identity_invalid", {});
    if (
      parsed.database.Name !== name ||
      parsed.database.group !== this.#env.TURSO_GROUP
    )
      throw new AppError("spike_platform_identity_mismatch", {});
    return {
      kind: "found",
      database: {
        id: parsed.database.DbId,
        name,
        engine:
          parsed.database.database_type === "tursodb"
            ? "turso_mvcc_remote"
            : parsed.database.database_type === "libsql"
              ? "libsql_remote"
              : "unknown",
      },
    };
  }

  async create(
    name: string,
    engine: RemoteEngine,
    signal: AbortSignal,
  ): ReturnType<RemotePlatform["create"]> {
    let status: number | null = null;
    try {
      const candidate = engine === "turso_mvcc_remote";
      const response = await this.#response(
        new URL(`${this.#v1}/databases`),
        "POST",
        signal,
        { name, group: this.#env.TURSO_GROUP, use_tursodb: candidate },
      );
      status = response.status;
      if (status === 409) return { kind: "collision" };
      if (status !== 200)
        throw new AppError("spike_platform_create_http_error", {});
      const parsed = Created(await response.json());
      if (parsed instanceof ArkErrors)
        throw new AppError("spike_platform_identity_invalid", {});
      const database = parsed.database;
      if (
        database.Name !== name ||
        (database.group !== undefined &&
          database.group !== this.#env.TURSO_GROUP)
      )
        throw new AppError("spike_platform_identity_mismatch", {});
      return {
        kind: "created",
        database: {
          id: database.DbId,
          name,
          url: `https://${database.Hostname}`,
        },
      };
    } catch (error) {
      throw new RemoteCreateError(status, error);
    }
  }

  async mint(name: string, signal: AbortSignal): Promise<string> {
    const url = new URL(
      `${this.#v1}/databases/${encodeURIComponent(name)}/auth/tokens`,
    );
    url.searchParams.set("expiration", `${MVCC_REMOTE_TOKEN_TTL_MINUTES}m`);
    url.searchParams.set("authorization", "full-access");
    const response = await this.#response(url, "POST", signal);
    if (response.status !== 200)
      throw new AppError("spike_platform_token_failed", {});
    const parsed = Token(await response.json());
    if (parsed instanceof ArkErrors)
      throw new AppError("spike_platform_token_invalid", {});
    return parsed.jwt;
  }

  async delete(name: string, signal: AbortSignal): Promise<void> {
    const response = await this.#response(
      new URL(`${this.#v1}/databases/${encodeURIComponent(name)}`),
      "DELETE",
      signal,
    );
    if (response.status !== 200 && response.status !== 404)
      throw new AppError("spike_platform_delete_failed", {});
    if (response.status === 200) await response.body?.cancel();
  }
}

export function createRemotePlatform(
  env: r<RemoteEnv>,
  request: r<RemoteRequest>,
): RemotePlatform {
  return new PlatformClient(env, request);
}
