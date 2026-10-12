import { Database } from "@tursodatabase/database";
import type { Connection } from "@tursodatabase/serverless";
import type { ControlResult } from "@server/common/control-db/client";
import {
  type CompiledQuery,
  type DatabaseConnection,
  type Driver,
  type QueryResult,
  type TransactionSettings,
} from "kysely";

class TursoConnection implements DatabaseConnection {
  #database: Database | Connection;
  readonly #transactionMode: "exclusive" | "concurrent";

  constructor(
    database: Database | Connection,
    transactionMode: "exclusive" | "concurrent",
  ) {
    this.#database = database;
    this.#transactionMode = transactionMode;
  }

  async batch(
    queries: r<readonly CompiledQuery[]>,
  ): Promise<readonly ControlResult[]> {
    const statements = queries.map((query) => ({
      sql: query.sql,
      args: query.parameters,
    }));
    // The SDK consumes bind arrays without writing them; avoid copying Kysely parameters.
    const results = await this.#database.batch(
      statements as Parameters<(Database | Connection)["batch"]>[0],
      {
        mode: this.#transactionMode === "exclusive" ? "write" : "concurrent",
        raw: false,
      },
    );
    // Explicit raw:false guarantees named object rows; the SDK type also includes raw arrays.
    return results as readonly ControlResult[];
  }

  async executeQuery<R>(query: r<CompiledQuery>): Promise<QueryResult<R>> {
    const result = (await this.batch([query]))[0]!;
    return {
      // Kysely's compiled query defines the row shape at this adapter boundary.
      rows: result.rows as R[],
      numAffectedRows: BigInt(result.rowsAffected),
    };
  }

  async *streamQuery<R>(
    query: r<CompiledQuery>,
  ): AsyncIterableIterator<QueryResult<R>> {
    const statement = await this.#database.prepare(query.sql);
    try {
      if (!statement.reader)
        throw new Error("Turso streaming requires a query that returns rows");
      for await (const row of statement.iterate(query.parameters)) {
        // Kysely owns the selected row type; no row or parameter clone is needed.
        yield { rows: [row as R] };
      }
    } finally {
      // Remote statements share their connection session and have no close method.
      if ("close" in statement) statement.close();
    }
  }

  async begin() {
    await this.#database.exec(
      this.#transactionMode === "exclusive" ? "BEGIN" : "BEGIN CONCURRENT",
    );
  }

  async commit() {
    await this.#database.exec("COMMIT");
  }

  async rollback() {
    if (this.#database.inTransaction) await this.#database.exec("ROLLBACK");
  }

  async close() {
    await this.#database.close();
  }

  replace(database: Database | Connection) {
    this.#database = database;
  }
}

export class TursoDriver implements Driver {
  readonly #connection: TursoConnection;
  readonly #open: r<() => Promise<Database | Connection>>;
  #available = Promise.resolve();
  #release: (() => void) | undefined;
  #closed = false;

  constructor(
    database: Database | Connection,
    open: r<() => Promise<Database | Connection>>,
    transactionMode: "exclusive" | "concurrent",
  ) {
    this.#connection = new TursoConnection(database, transactionMode);
    this.#open = open;
  }

  init(): Promise<void> {
    return Promise.resolve();
  }

  async acquireConnection(): Promise<TursoConnection> {
    const previous = this.#available;
    const lease = Promise.withResolvers<void>();
    this.#available = lease.promise;
    await previous;
    if (this.#closed) {
      lease.resolve();
      throw new Error("Turso connection is closed");
    }
    this.#release = lease.resolve;
    return this.#connection;
  }

  async releaseConnection(connection: DatabaseConnection): Promise<void> {
    if (connection !== this.#connection || this.#release === undefined)
      throw new Error("Turso connection lease is not held");
    const release = this.#release;
    this.#release = undefined;
    release();
  }

  async beginTransaction(
    connection: DatabaseConnection,
    settings: r<TransactionSettings>,
  ): Promise<void> {
    if (
      settings.isolationLevel !== undefined &&
      settings.isolationLevel !== "snapshot"
    )
      throw new Error(
        "Turso concurrent transactions provide snapshot isolation",
      );
    if (settings.accessMode === "read only")
      throw new Error("Turso does not enforce read-only transactions");
    if (connection !== this.#connection)
      throw new Error("Turso connection is not owned by this driver");
    await this.#connection.begin();
  }

  async commitTransaction(connection: DatabaseConnection): Promise<void> {
    if (connection !== this.#connection)
      throw new Error("Turso connection is not owned by this driver");
    await this.#connection.commit();
  }

  async rollbackTransaction(connection: DatabaseConnection): Promise<void> {
    if (connection !== this.#connection)
      throw new Error("Turso connection is not owned by this driver");
    await this.#connection.rollback();
  }

  async batch(
    queries: r<readonly CompiledQuery[]>,
  ): Promise<readonly ControlResult[]> {
    const connection = await this.acquireConnection();
    try {
      return await connection.batch(queries);
    } finally {
      await this.releaseConnection(connection);
    }
  }

  async recover(): Promise<void> {
    const connection = await this.acquireConnection();
    try {
      await connection.close();
      // Existing Kysely consumers keep this wrapper; only its native resource changes.
      connection.replace(await this.#open());
    } finally {
      await this.releaseConnection(connection);
    }
  }

  async destroy(): Promise<void> {
    const connection = await this.acquireConnection();
    this.#closed = true;
    try {
      await connection.close();
    } finally {
      await this.releaseConnection(connection);
    }
  }
}
