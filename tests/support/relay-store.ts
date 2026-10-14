import { createClient, type Client } from "@libsql/client";
import { createLogger } from "@server/common/platform/logger";
import {
  DELIVERIES_PER_DESTINATION,
  DELIVERY_DEDUPE_WINDOW_MS,
  DELIVERY_PURGE_LIMIT,
  STALE_CLAIM_MS,
} from "@server/notification-relay/limits";
import { openRelayDb } from "@server/notification-relay/store/client";
import { migrateRelayDb } from "@server/notification-relay/store/migrate";
import {
  RelayQueries,
  type DeliveryPolicy,
} from "@server/notification-relay/store/queries";
import { readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { makeTempDir } from "./tmp";

export const RELAY_DELIVERY_POLICY: DeliveryPolicy = {
  windowMs: DELIVERY_DEDUPE_WINDOW_MS,
  staleClaimMs: STALE_CLAIM_MS,
  perDestination: DELIVERIES_PER_DESTINATION,
  purgeLimit: DELIVERY_PURGE_LIMIT,
};

function text(value: unknown): string {
  if (value instanceof Uint8Array) return Buffer.from(value).toString("hex");
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function statementText(statement: unknown): string {
  if (typeof statement === "string") return statement;
  const { sql, args } = statement as { sql: string; args?: unknown };
  const values = Array.isArray(args)
    ? args
    : Object.values((args ?? {}) as object);
  return `${sql} ${values.map(text).join(" ")}`;
}

/** Every statement the wrapped libSQL clients run, with its arguments, as text. */
class StatementLog {
  readonly lines: string[] = [];

  wrap(client: Client): Client {
    return new Proxy(client, {
      get: (target, property) => {
        const value: unknown = Reflect.get(target, property, target);
        if (typeof value !== "function") return value;
        if (property === "transaction")
          return async (...args: readonly unknown[]) =>
            this.wrap((await Reflect.apply(value, target, args)) as Client);
        if (!["execute", "batch", "executeMultiple"].includes(String(property)))
          return value.bind(target);
        return (...args: readonly unknown[]) => {
          this.#record(String(property), args);
          return Reflect.apply(value, target, args) as unknown;
        };
      },
    });
  }

  #record(method: string, args: readonly unknown[]) {
    const [first] = args;
    const batch: readonly unknown[] = Array.isArray(first) ? first : [first];
    for (const statement of batch)
      this.lines.push(`${method}: ${statementText(statement)}`);
  }
}

/** A migrated registration database in a temporary directory whose every statement is recorded. */
export async function openRelayStore(
  policy: r<DeliveryPolicy> = RELAY_DELIVERY_POLICY,
) {
  const directory = await makeTempDir("telephone-computer-relay-db-");
  const log = new StatementLog();
  const lines: string[] = [];
  const logger = createLogger({
    service: "notification-relay",
    sink: (line) => lines.push(line),
    strict: true,
  });
  try {
    const store = await openRelayDb(
      {
        url: pathToFileURL(join(directory, "relay.db")).href,
        busyTimeoutMs: 5000,
        requestTimeoutMs: 5000,
        logger,
      },
      fetch,
      (config) => log.wrap(createClient(config)),
    );
    await migrateRelayDb(store.db);
    return {
      store,
      queries: new RelayQueries(store, policy),
      statements: log.lines,
      lines,
      /** The bytes of every file the database left in its directory. */
      files: async () =>
        Promise.all(
          (await readdir(directory)).map((name) =>
            readFile(join(directory, name)),
          ),
        ),
      cleanup: async () => {
        try {
          await store.close();
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
