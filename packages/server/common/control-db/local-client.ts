import type { Client, Transaction, TransactionMode } from "@libsql/client";
import { AppError } from "@server/common/platform/errors";
import { isBusy } from "@server/common/platform/sqlite";

// Calls that run statements on the client's cached connection.
const STATEMENT_CALLS: ReadonlySet<PropertyKey> = new Set([
  "batch",
  "execute",
  "executeMultiple",
  "migrate",
]);
// Calls that end an interactive transaction.
const TRANSACTION_ENDS: ReadonlySet<PropertyKey> = new Set([
  "close",
  "commit",
  "rollback",
]);

class Gate {
  #tail: Promise<void> = Promise.resolve();

  // Resolves once every earlier holder has released; the caller must release in turn.
  enter(): Promise<() => void> {
    const previous = this.#tail;
    const released = Promise.withResolvers<void>();
    this.#tail = released.promise;
    return previous.then(() => () => {
      released.resolve();
    });
  }
}

// libSQL's local file client runs each call synchronously on one cached native connection,
// and waits for another writer's lock natively, blocking the event loop. Two hazards follow:
//
// - A statement that fails busy is left un-reset: the connection keeps the next write's
//   transaction open, holding the write lock, and a later rollback discards that
//   acknowledged write (C89). A busy failure therefore replaces the connection before any
//   other call runs.
// - An interactive transaction holds the write lock across awaits. A statement of the same
//   process that waited natively for it would block the event loop the transaction needs to
//   finish. The transaction therefore holds the gate from BEGIN to its end, so this client's
//   other calls wait asynchronously, and its BEGIN never waits natively: a busy BEGIN fails at
//   once for the caller to retry. Statements inside it must use the transaction, never the
//   client, which waits for the transaction to end.
//
// Each call is synchronous inside, so running them one at a time costs no concurrency.
export function serializeLocalClient(
  client: Client,
  configure: r<(client: Client) => Promise<void>>,
): Client {
  const gate = new Gate();
  const replace = async () => {
    try {
      // The file client's reconnect returns a promise although the shared type says void.
      await Promise.resolve(client.reconnect());
      await configure(client);
    } catch (cause) {
      throw new AppError("control_db_recovery_failed", { cause });
    }
  };
  const settle = async <T>(call: r<() => Promise<T>>): Promise<T> => {
    try {
      return await call();
    } catch (error) {
      if (isBusy(error)) await replace();
      throw error;
    }
  };
  const statement = async (call: r<() => Promise<unknown>>) => {
    const release = await gate.enter();
    try {
      return await settle(call);
    } finally {
      release();
    }
  };
  const begin = async (mode: TransactionMode | undefined) => {
    await client.execute("PRAGMA busy_timeout = 0");
    let transaction: Transaction;
    try {
      transaction = await client.transaction(mode);
    } catch (error) {
      // The connection stays the client's and waits again like the others.
      await configure(client);
      throw error;
    }
    // The transaction took that connection; the client's next one gets the usual settings.
    try {
      await configure(client);
    } catch (error) {
      transaction.close();
      throw error;
    }
    return transaction;
  };
  const transaction = async (mode: TransactionMode | undefined) => {
    const release = await gate.enter();
    try {
      return new Proxy(await settle(() => begin(mode)), releasing(release));
    } catch (error) {
      release();
      throw error;
    }
  };
  return new Proxy(client, {
    get: (target, property) => {
      if (property === "transaction") return transaction;
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      if (!STATEMENT_CALLS.has(property)) return value.bind(target);
      return (...args: readonly unknown[]) =>
        statement(() => Promise.resolve(Reflect.apply(value, target, args)));
    },
  });
}

// Releases the gate once, when the transaction commits, rolls back or closes.
function releasing(release: r<() => void>): ProxyHandler<Transaction> {
  let held = true;
  const end = () => {
    if (held) release();
    held = false;
  };
  return {
    get: (target, property) => {
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      if (!TRANSACTION_ENDS.has(property)) return value.bind(target);
      return async (...args: readonly unknown[]) => {
        try {
          return await Promise.resolve(Reflect.apply(value, target, args));
        } finally {
          end();
        }
      };
    },
  };
}
