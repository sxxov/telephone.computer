import { getCurrentDBAdapterAsyncLocalStorage } from "@better-auth/core/context";
import type { ControlDb } from "@server/common/control-db/client";
import type { ControlSchema } from "@server/common/control-db/schema";
import { AppError } from "@server/common/platform/errors";
import {
  Kysely,
  SqliteAdapter,
  SqliteIntrospector,
  SqliteQueryCompiler,
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
  type KyselyPlugin,
  type QueryResult,
  type Transaction,
} from "kysely";
import { AsyncLocalStorage } from "node:async_hooks";
import { AUTH_TRANSACTION_RETRY } from "../limits";

type HookContexts = Awaited<
  ReturnType<typeof getCurrentDBAdapterAsyncLocalStorage>
>;
type PendingHooks = NonNullable<
  ReturnType<HookContexts["getStore"]>
>["pendingHooks"];
type Callback<T> = r<(trx: Transaction<ControlSchema>) => Promise<T>>;

// One attempt of a Better Auth transaction. A mail sent inside it is written on its
// transaction, and a mail failure that Better Auth swallows still rolls it back.
export type AuthAttempt = {
  transaction: Transaction<ControlSchema>;
  failure: { cause: unknown } | null;
};

// Better Auth's statements outside a transaction each commit alone, so a busy one changed
// nothing and runs again through the control DB's write retry.
class StatementConnection implements DatabaseConnection {
  readonly #control: ControlDb;
  readonly #signal: r<() => AbortSignal>;

  constructor(control: ControlDb, signal: r<() => AbortSignal>) {
    this.#control = control;
    this.#signal = signal;
  }

  async executeQuery<R>(query: r<CompiledQuery>): Promise<QueryResult<R>> {
    const result = await this.#control.withWriteRetry(
      () => this.#control.run(query),
      this.#signal(),
    );
    return {
      // libSQL rows expose their columns as own enumerable fields, as kysely-libsql reads them;
      // Kysely types each row as the query's result shape.
      rows: result.rows.map((row) => ({ ...row })) as R[],
      numAffectedRows: BigInt(result.rowsAffected),
    };
  }

  streamQuery(): never {
    throw new AppError("auth_stream_unsupported", {});
  }
}

class StatementDriver implements Driver {
  readonly #connection: StatementConnection;

  constructor(connection: StatementConnection) {
    this.#connection = connection;
  }

  init(): Promise<void> {
    return Promise.resolve();
  }

  acquireConnection(): Promise<StatementConnection> {
    return Promise.resolve(this.#connection);
  }

  // Better Auth's transactions run whole through AuthDatabase and never reach this driver.
  beginTransaction(): Promise<void> {
    return Promise.reject(new AppError("auth_transaction_unrouted", {}));
  }

  commitTransaction(): Promise<void> {
    return Promise.reject(new AppError("auth_transaction_unrouted", {}));
  }

  rollbackTransaction(): Promise<void> {
    return Promise.reject(new AppError("auth_transaction_unrouted", {}));
  }

  releaseConnection(): Promise<void> {
    return Promise.resolve();
  }

  destroy(): Promise<void> {
    return Promise.resolve();
  }
}

// Better Auth's database handle on the control DB. Every write goes through the control DB's
// write retry (target §5.1): a plain statement alone, a transaction whole.
export class AuthDatabase {
  readonly db: Kysely<ControlSchema>;
  readonly #control: ControlDb;
  readonly #signal: r<() => AbortSignal>;
  readonly #attempts = new AsyncLocalStorage<wr<AuthAttempt>>();

  constructor(control: ControlDb, signal: r<() => AbortSignal>) {
    this.#control = control;
    this.#signal = signal;
    const connection = new StatementConnection(control, signal);
    const db = new Kysely<ControlSchema>({
      dialect: {
        createAdapter: () => new SqliteAdapter(),
        createDriver: () => new StatementDriver(connection),
        createIntrospector: (kysely) => new SqliteIntrospector(kysely),
        createQueryCompiler: () => new SqliteQueryCompiler(),
      },
    });
    this.db = new Proxy(db, {
      get: (target, property) => {
        if (property === "transaction")
          return () => ({
            execute: <T>(callback: Callback<T>) => this.#transaction(callback),
          });
        const value: unknown = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }

  // The transaction attempt whose callback is running, if any.
  get attempt(): wr<AuthAttempt> | undefined {
    return this.#attempts.getStore();
  }

  // On a busy or conflict error the attempt rolls back and Better Auth's callback runs again
  // after a jittered wait; a local file client recovers in between (C89). The callback holds
  // only database work, and a failed BEGIN fails at once instead of blocking the event loop.
  #transaction<T>(callback: Callback<T>): Promise<T> {
    return this.#control.withWriteRetry(
      () => this.#attempt(callback),
      this.#signal(),
      AUTH_TRANSACTION_RETRY,
    );
  }

  async #attempt<T>(callback: Callback<T>): Promise<T> {
    const contexts = await getCurrentDBAdapterAsyncLocalStorage();
    let hooks: PendingHooks | undefined;
    // Better Auth queues after-commit hooks on the context its transaction callback runs in;
    // this attempt's statements run inside that context and find its queue.
    const capture: KyselyPlugin = {
      transformQuery: (args) => {
        const context = contexts.getStore();
        if (context?.isTransactionActive === true)
          hooks ??= context.pendingHooks;
        return args.node;
      },
      transformResult: (args) => Promise.resolve(args.result),
    };
    let committed = false;
    try {
      const result = await this.#control.db
        .transaction()
        .execute(async (trx) => {
          const attempt: wr<AuthAttempt> = {
            transaction: trx.withPlugin(capture),
            failure: null,
          };
          const value = await this.#attempts.run(attempt, () =>
            callback(attempt.transaction),
          );
          // Better Auth logs and swallows a failed mail send; the account must not commit
          // without its verification job.
          if (attempt.failure !== null)
            throw new AppError("auth_email_enqueue_failed", {
              cause: attempt.failure.cause,
            });
          return value;
        });
      committed = true;
      return result;
    } finally {
      // The queue started empty, so it holds only this rolled-back attempt's hooks, which
      // would otherwise run after a later attempt commits.
      if (!committed) hooks?.splice(0);
    }
  }
}
