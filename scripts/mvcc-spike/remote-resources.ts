import { AppError } from "@server/common/platform/errors";
import type { RemoteEnv } from "./remote-env";
import {
  createRemotePlatform,
  RemoteCreateError,
  type RemoteEngine,
  type RemotePlatform,
  type RemoteRequest,
} from "./remote-platform";
import type { createSpikeReport } from "./report";

export type RemoteDatabase = { name: string; url: string; authToken: string };
export type RemoteDatabases = {
  libsql_remote: RemoteDatabase;
  turso_mvcc_remote: RemoteDatabase;
};
type Ownership = { name: string; engine: RemoteEngine; id: string | null };
type Report = ReturnType<typeof createSpikeReport>;

async function createOwned(
  platform: RemotePlatform,
  report: r<Report>,
  name: string,
  engine: RemoteEngine,
  owned: wr<Ownership[]>,
): Promise<RemoteDatabase> {
  let endpoint: RemoteDatabase | undefined;
  const created = await report.run(
    { engine, stage: "remote_resource_create" },
    async (signal) => {
      const before = await platform.inspect(name, signal);
      if (before.kind !== "missing")
        throw new AppError("spike_database_name_collision", {});
      const recorded = await report.run(
        { engine, stage: "remote_resource_intent" },
        async () => ({ exitCode: 0, metrics: { name, created: false } }),
      );
      if (!recorded) throw new AppError("spike_database_intent_failed", {});
      try {
        const result = await platform.create(name, engine, signal);
        if (result.kind === "collision")
          throw new AppError("spike_database_name_collision", {});
        owned.push({ name, engine, id: result.database.id });
        const confirmed = await platform.inspect(name, signal);
        if (
          confirmed.kind !== "found" ||
          confirmed.database.id !== result.database.id ||
          confirmed.database.engine !== engine
        )
          throw new AppError("spike_database_engine_unconfirmed", {});
        const authToken = await platform.mint(name, signal);
        endpoint = { name, url: result.database.url, authToken };
      } catch (error) {
        if (error instanceof RemoteCreateError) {
          if (error.status === 200) {
            // A successful create response proves ownership even if its body is invalid.
            owned.push({ name, engine, id: null });
          } else if (error.status === null || error.status >= 500) {
            await report.run(
              { engine, stage: "remote_resource_unresolved" },
              async () => ({
                exitCode: 1,
                metrics: { name, unresolved: true },
              }),
            );
            // A lost response is cleanup-only ownership after exact name/group/engine inspection.
            const witness = await platform.inspect(name, signal);
            if (witness.kind === "found" && witness.database.engine === engine)
              owned.push({ name, engine, id: witness.database.id });
            else
              throw new AppError("spike_database_creation_unresolved", {
                cause: error,
              });
          }
        }
        throw error;
      }
      return { exitCode: 0, metrics: { name, created: true } };
    },
  );
  if (!created || endpoint === undefined)
    throw new AppError("spike_database_create_failed", {});
  return endpoint;
}

async function deleteOwned(
  platform: RemotePlatform,
  report: r<Report>,
  witness: r<Ownership>,
): Promise<boolean> {
  return report.run(
    { engine: witness.engine, stage: "remote_resource_delete" },
    async (signal) => {
      const before = await platform.inspect(witness.name, signal);
      if (before.kind === "missing")
        return {
          exitCode: 0,
          metrics: {
            name: witness.name,
            deleted: false,
            verifiedMissing: true,
          },
        };
      if (witness.id !== null && before.database.id !== witness.id)
        throw new AppError("spike_database_ownership_changed", {});
      await platform.delete(witness.name, signal);
      const after = await platform.inspect(witness.name, signal);
      if (after.kind !== "missing")
        throw new AppError("spike_database_cleanup_unverified", {});
      return {
        exitCode: 0,
        metrics: { name: witness.name, deleted: true, verifiedMissing: true },
      };
    },
  );
}

async function cleanup(
  platform: RemotePlatform,
  report: r<Report>,
  owned: r<Ownership[]>,
): Promise<void> {
  const results = await Promise.allSettled(
    owned.map((witness) => deleteOwned(platform, report, witness)),
  );
  if (results.some((result) => result.status === "rejected" || !result.value))
    throw new AppError("spike_database_cleanup_failed", {});
}

export async function withRemoteDatabases<T>(
  env: r<RemoteEnv>,
  report: r<Report>,
  run: r<(databases: r<RemoteDatabases>) => Promise<T>>,
  request: r<RemoteRequest> = fetch,
): Promise<T> {
  const platform = createRemotePlatform(env, request);
  const owned: Ownership[] = [];
  let workloadFailed = false;
  let workloadError: unknown;
  try {
    const candidate = await createOwned(
      platform,
      report,
      `spike-mvcc-c-${crypto.randomUUID().replaceAll("-", "")}`,
      "turso_mvcc_remote",
      owned,
    );
    const baseline = await createOwned(
      platform,
      report,
      `spike-libsql-b-${crypto.randomUUID().replaceAll("-", "")}`,
      "libsql_remote",
      owned,
    );
    // The callback closes all stage clients before settling; only then may deletion begin.
    return await run({ libsql_remote: baseline, turso_mvcc_remote: candidate });
  } catch (error) {
    workloadFailed = true;
    workloadError = error;
    throw error;
  } finally {
    try {
      await cleanup(platform, report, owned);
    } catch (error) {
      if (workloadFailed)
        throw new AppError("spike_database_workload_and_cleanup_failed", {
          cause: new AggregateError([workloadError, error]),
        });
      throw error;
    }
  }
}
