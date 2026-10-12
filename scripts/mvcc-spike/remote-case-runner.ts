import assert from "node:assert/strict";
import type { ControlDb } from "@server/common/control-db/client";
import type { Clock } from "@server/common/platform/clock";
import { AppError } from "@server/common/platform/errors";
import type { createLogger } from "@server/common/platform/logger";
import { sql } from "kysely";
import { runConnectionSuites } from "./case-runner";
import { MVCC_REMOTE_QUERY_TIMEOUT_MS, MVCC_WRITERS } from "./limits";
import { remoteProcessCases } from "./remote-process-cases";
import type { RemoteDatabases, RemoteDatabase } from "./remote-resources";
import type { createSpikeReport } from "./report";
import {
  withSpikeFixture,
  type SpikeStorage,
  type SpikeContext,
} from "./resources";
import { openLibsqlRemoteControlDb } from "./libsql-remote-client";
import { openServerlessControlDb } from "./serverless-client";

type RemoteEngine = "libsql_remote" | "turso_mvcc_remote";
type RemoteOpener = (
  engine: RemoteEngine,
  endpoint: r<RemoteDatabase>,
  mode: "exclusive" | "concurrent",
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
) => Promise<ControlDb>;

export function openRemoteSpikeConnection(
  engine: RemoteEngine,
  endpoint: r<RemoteDatabase>,
  mode: "exclusive" | "concurrent",
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
): Promise<ControlDb> {
  return engine === "libsql_remote"
    ? openLibsqlRemoteControlDb({
        url: endpoint.url,
        authToken: endpoint.authToken,
        queryTimeoutMs: MVCC_REMOTE_QUERY_TIMEOUT_MS,
        logger,
      })
    : openServerlessControlDb(
        {
          url: endpoint.url,
          authToken: endpoint.authToken,
          queryTimeoutMs: MVCC_REMOTE_QUERY_TIMEOUT_MS,
          transactionMode: mode,
          logger,
        },
        clock,
      );
}

async function resetApplicationSchema(
  control: ControlDb,
  preserved: ReadonlySet<string>,
) {
  const tables = await control.db.introspection.getTables();
  const application = tables.filter((table) => !preserved.has(table.name));
  const references = await Promise.all(
    application.map(async (table) => ({
      name: table.name,
      parents: (
        await sql<{
          table: string;
        }>`PRAGMA foreign_key_list(${sql.lit(table.name)})`.execute(control.db)
      ).rows.map((row) => row.table),
    })),
  );
  const remaining = new Set(application.map((table) => table.name));
  const ordered: string[] = [];
  while (remaining.size !== 0) {
    const next = [...remaining].find(
      (name) =>
        !references.some(
          (table) =>
            table.name !== name &&
            remaining.has(table.name) &&
            table.parents.includes(name),
        ),
    );
    if (next === undefined)
      throw new AppError("remote_reset_foreign_key_cycle", {});
    remaining.delete(next);
    ordered.push(next);
  }
  if (ordered.length !== 0)
    await control.batch(
      ordered.map((name) => control.db.schema.dropTable(name).compile()),
    );
  const after = await control.db.introspection.getTables();
  assert(after.every((table) => preserved.has(table.name)));
  return { droppedTables: ordered.length, preservedTables: [...preserved] };
}

export function createRemoteStorage(
  endpoints: r<RemoteDatabases>,
  logger: r<ReturnType<typeof createLogger>>,
  report: r<ReturnType<typeof createSpikeReport>>,
  openConnection: r<RemoteOpener>,
): SpikeStorage {
  const initialTables = new Map<RemoteEngine, ReadonlySet<string>>();
  let canReset = true;
  return {
    withScope: async (engine, scope, writers, clock, work) => {
      if (engine !== "libsql_remote" && engine !== "turso_mvcc_remote")
        throw new RangeError("Unsupported remote engine");
      if (!canReset)
        throw new AppError("remote_previous_clients_not_closed", {});
      canReset = false;
      const endpoint = endpoints[engine];
      const open = (mode: "exclusive" | "concurrent") =>
        openConnection(engine, endpoint, mode, clock, logger);
      let resetClient: ControlDb | undefined;
      let resetClosed = false;
      let reset = false;
      try {
        reset = await report.run(
          { engine, writers, stage: `${scope}.reset` },
          async () => {
            resetClient = await open("exclusive");
            let preserved = initialTables.get(engine);
            if (preserved === undefined) {
              preserved = new Set([
                "__turso_internal_mvcc_meta",
                ...(await resetClient.db.introspection.getTables()).map(
                  (table) => table.name,
                ),
              ]);
              initialTables.set(engine, preserved);
            }
            return {
              exitCode: 0,
              metrics: await resetApplicationSchema(resetClient, preserved),
            };
          },
        );
      } finally {
        const client = resetClient;
        resetClosed = await report.run(
          { engine, writers, stage: `${scope}.reset_close` },
          async () => {
            if (client !== undefined) await client.close();
            return {
              exitCode: 0,
              metrics: { closed: client === undefined ? 0 : 1 },
            };
          },
        );
      }
      if (!reset || !resetClosed)
        throw new AppError("remote_schema_reset_failed", {});
      const outcome = await work(open);
      canReset = outcome.closed;
      return outcome;
    },
  };
}

async function runHostedProcesses(
  context: r<SpikeContext>,
  endpoints: r<RemoteDatabases>,
  engine: RemoteEngine,
) {
  const endpoint = endpoints[engine];
  const connection = {
    engine,
    url: endpoint.url,
    authToken: endpoint.authToken,
    queryTimeoutMs: MVCC_REMOTE_QUERY_TIMEOUT_MS,
  };
  for (const writers of MVCC_WRITERS)
    for (const scenario of remoteProcessCases)
      await withSpikeFixture(
        context,
        engine,
        scenario.name,
        writers,
        scenario.chatCount,
        async (controls, clock, fixture, signal) => ({
          exitCode: 0,
          metrics: await scenario.run(
            connection,
            controls[0]!,
            fixture,
            clock,
            context.logger,
            writers,
            signal,
          ),
        }),
      );
}

export async function runRemoteCases(
  context: r<SpikeContext>,
  endpoints: r<RemoteDatabases>,
) {
  for (const engine of ["libsql_remote", "turso_mvcc_remote"] as const) {
    await runConnectionSuites(context, engine);
    await runHostedProcesses(context, endpoints, engine);
  }
}
