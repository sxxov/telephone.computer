import type { ResultSet } from "@libsql/client";
import { Sqlite3Client, Sqlite3Transaction } from "@libsql/client/sqlite3";
import { AsyncLocalStorage } from "node:async_hooks";
import { join } from "node:path";

// Counts the libSQL calls one process makes, split into the control DB and
// tenant DBs (P2-09's round trips). Local files stand in for Turso here; each
// counted call is one Hrana request against a remote database: an execute,
// a batch, a script, or one statement, batch, commit or rollback of an
// interactive transaction. Test harness only: it patches the local client's
// methods in this process. Calls made while serving a request count against
// that request's route (`roundTripScope`); the rest against "background"
// (ticks, sweeps and control jobs).

type Kind = "control" | "tenant";
type Count = {
  calls: number;
  rowsWritten: number;
  byScope: Record<string, number>;
};
export type RoundTrips = Record<Kind, Count>;
/** The route a request's DB calls count against. */
export const roundTripScope = new AsyncLocalStorage<string>();
type Method = (this: object, ...args: readonly unknown[]) => Promise<unknown>;

const CLIENT_METHODS = ["execute", "batch", "executeMultiple", "migrate"];
const TRANSACTION_METHODS = [
  "execute",
  "batch",
  "executeMultiple",
  "commit",
  "rollback",
];

function rowsOf(result: unknown): number {
  const sets: readonly unknown[] = Array.isArray(result) ? result : [result];
  let rows = 0;
  for (const set of sets)
    if (typeof set === "object" && set !== null && "rowsAffected" in set)
      rows += Number((set as ResultSet).rowsAffected);
  return rows;
}

function original(prototype: object, name: string): Method {
  const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
  if (typeof descriptor?.value !== "function")
    throw new TypeError(`libSQL client has no ${name}`);
  return descriptor.value as Method;
}

/**
 * Patches the local libSQL client so every call is counted against the
 * database it reaches: a file under `tenantRoot` is a tenant DB, any other
 * the control DB. `onCall` sees the running counts after each call.
 */
export function countRoundTrips(
  tenantRoot: string,
  onCall: (counts: r<RoundTrips>) => void = () => undefined,
): RoundTrips {
  const counts: RoundTrips = {
    control: { calls: 0, rowsWritten: 0, byScope: {} },
    tenant: { calls: 0, rowsWritten: 0, byScope: {} },
  };
  const kinds = new WeakMap<object, Kind>();
  const execute = original(Sqlite3Client.prototype, "execute");
  const begin = original(Sqlite3Client.prototype, "transaction");
  async function kindOf(client: object): Promise<Kind> {
    const known = kinds.get(client);
    if (known !== undefined) return known;
    const list = (await execute.call(
      client,
      "PRAGMA database_list",
    )) as ResultSet;
    const file = String(list.rows[0]?.file ?? "");
    const kind = file.startsWith(join(tenantRoot, "/")) ? "tenant" : "control";
    kinds.set(client, kind);
    return kind;
  }
  function count(kind: Kind, result: unknown) {
    const count = counts[kind];
    const scope = roundTripScope.getStore() ?? "background";
    count.calls += 1;
    count.rowsWritten += rowsOf(result);
    count.byScope[scope] = (count.byScope[scope] ?? 0) + 1;
    onCall(counts);
  }
  for (const name of CLIENT_METHODS) {
    const method = original(Sqlite3Client.prototype, name);
    Object.defineProperty(Sqlite3Client.prototype, name, {
      value: async function (this: object, ...args: readonly unknown[]) {
        const kind = await kindOf(this);
        const result = await method.call(this, ...args);
        count(kind, result);
        return result;
      },
    });
  }
  // A transaction starts on the next statement's request; its statements count against the client's database.
  Object.defineProperty(Sqlite3Client.prototype, "transaction", {
    value: async function (this: object, ...args: readonly unknown[]) {
      const kind = await kindOf(this);
      const transaction = (await begin.call(this, ...args)) as object;
      kinds.set(transaction, kind);
      return transaction;
    },
  });
  for (const name of TRANSACTION_METHODS) {
    const method = original(Sqlite3Transaction.prototype, name);
    Object.defineProperty(Sqlite3Transaction.prototype, name, {
      value: async function (this: object, ...args: readonly unknown[]) {
        const result = await method.call(this, ...args);
        count(kinds.get(this) ?? "control", result);
        return result;
      },
    });
  }
  return counts;
}
