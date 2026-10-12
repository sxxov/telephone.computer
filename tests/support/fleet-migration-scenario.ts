import type { ControlDb } from "@server/common/control-db/client";
import type { Clock } from "@server/common/platform/clock";
import { createLogger } from "@server/common/platform/logger";
import { createTenantPool } from "@server/common/tenant-db/pool";
import type { TenantDbProvider } from "@server/common/tenant-db/provider";
import { expect } from "bun:test";
import {
  spawnFleetApi,
  waitForFleetEvents,
  type FleetEvent,
} from "./fleet-api-process";
import { makeFleetDb } from "./fleet-migration-fixture";
import {
  nextTenantMigrations,
  tenantReaderRange,
} from "./tenant-migration-lists";

type FleetProcess = ReturnType<typeof spawnFleetApi>;

function heldCount(events: readonly FleetEvent[], phase: string) {
  return new Set(
    events
      .filter(
        (event) => event.event === "fleet.test_held" && event.phase === phase,
      )
      .map((event) => event.tenantId),
  ).size;
}

async function assertCanaryFirst(
  control: ControlDb,
  ids: readonly string[],
  signal: AbortSignal,
  processes: readonly FleetProcess[],
) {
  const count = Math.max(1, Math.ceil(ids.length / 100));
  await waitForFleetEvents(
    processes,
    (events) => heldCount(events, "canary") >= Math.min(8, count),
    signal,
  );
  const cohort = await control.db
    .selectFrom("tenant_fleet_canaries")
    .select("tenant_id")
    .orderBy("tenant_id")
    .execute();
  expect(cohort).toEqual(
    ids.slice(0, count).map((tenant_id) => ({ tenant_id })),
  );
  const jobs = await control.db
    .selectFrom("jobs")
    .select("tenant_id")
    .where("kind", "=", "migrate_tenant")
    .orderBy("tenant_id")
    .execute();
  expect(jobs).toEqual(cohort);
  expect(
    await control.db
      .selectFrom("tenant_fleet_rollouts")
      .select("phase")
      .execute(),
  ).toEqual([{ phase: "canary" }]);
  await Promise.all(
    processes.map((process) => process.command("release_canary")),
  );
  await waitForFleetEvents(
    processes,
    (events) => heldCount(events, "remainder") >= 8,
    signal,
  );
  const persisted = await control.db
    .selectFrom("tenant_fleet_canaries")
    .select("tenant_id")
    .orderBy("tenant_id")
    .execute();
  expect(persisted).toEqual(cohort);
  const completed = await control.db
    .selectFrom("jobs")
    .select(["tenant_id", "state"])
    .where("tenant_id", "in", ids.slice(0, count))
    .orderBy("tenant_id")
    .execute();
  expect(completed).toEqual(
    cohort.map(({ tenant_id }) => ({ tenant_id, state: "succeeded" })),
  );
  const leased = await control.db
    .selectFrom("jobs")
    .select("id")
    .where("kind", "=", "migrate_tenant")
    .where("state", "=", "leased")
    .execute();
  expect(leased).toHaveLength(8);
  return cohort;
}

async function killAndRestart(
  options: r<{ url: string; root: string; count: number; now: number }>,
  signal: AbortSignal,
  processes: readonly FleetProcess[],
) {
  const victim = processes.find((process) =>
    process.events.some(
      (event) =>
        event.event === "fleet.test_held" && event.phase === "remainder",
    ),
  );
  if (victim === undefined)
    throw new Error("The killed API must own leased migration work");
  const surviving = processes.filter((process) => process !== victim);
  victim.child.kill("SIGKILL");
  const killed = await victim.exited;
  expect(killed.code).not.toBe(0);
  expect(killed.stderr).toBe("");
  await Promise.all(
    surviving.map((process) => process.command("release_remainder")),
  );
  const now = options.now + 200;
  await Promise.all(surviving.map((process) => process.command("tick", now)));
  const replacement = spawnFleetApi(
    {
      url: options.url,
      root: options.root,
      count: options.count,
      now,
      hold: false,
      seed: 3,
    },
    signal,
  );
  try {
    await replacement.ready;
    const alive = [...surviving, replacement];
    await waitForFleetEvents(
      alive,
      (events) =>
        events.some(
          (event) =>
            event.event === "fleet.migration" && event.state === "complete",
        ),
      signal,
    );
    await waitForFleetEvents(
      alive,
      (events) =>
        new Set(
          [...victim.events, ...events]
            .filter(
              (event) => event.event === "job.complete" && event.state === "ok",
            )
            .map((event) => event.jobId),
        ).size === options.count,
      signal,
    );
    return { killedExitCode: killed.code, replacement, now };
  } catch (error) {
    if (replacement.child.exitCode === null) replacement.child.kill("SIGKILL");
    await replacement.exited;
    throw error;
  }
}

async function assertFleetReceipts(
  control: ControlDb,
  provider: r<TenantDbProvider>,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  ids: readonly string[],
  signal: AbortSignal,
  processes: readonly FleetProcess[],
) {
  const tenants = await control.db
    .selectFrom("tenants")
    .select(["user_id", "schema_version"])
    .orderBy("user_id")
    .execute();
  expect(tenants).toEqual(
    ids.map((user_id) => ({ user_id, schema_version: 2 })),
  );
  const jobs = await control.db
    .selectFrom("jobs")
    .select(["state", "attempt"])
    .where("kind", "=", "migrate_tenant")
    .execute();
  expect(jobs).toHaveLength(ids.length);
  expect(jobs.every((job) => job.state === "succeeded")).toBe(true);
  expect(jobs.some((job) => job.attempt > 1)).toBe(true);
  const pool = createTenantPool(
    provider,
    clock,
    {
      capacity: 8,
      renewBeforeMs: 60_000,
      busyTimeoutMs: 5000,
      requestTimeoutMs: 10_000,
    },
    tenantReaderRange,
    nextTenantMigrations,
    logger,
  );
  try {
    for (let offset = 0; offset < ids.length; offset += 8) {
      const receipts = await Promise.all(
        ids
          .slice(offset, offset + 8)
          .map((id) =>
            pool.read(id, signal, (db) =>
              db
                .selectFrom("schema_migrations")
                .select(["version", "min_supported"])
                .orderBy("version")
                .execute(),
            ),
          ),
      );
      for (const receipt of receipts)
        expect(receipt).toEqual({
          kind: "ready",
          value: [
            { version: 1, min_supported: 1 },
            { version: 2, min_supported: 1 },
          ],
        });
    }
  } finally {
    await pool.close();
  }
  const observed = processes
    .flatMap((process) => process.events)
    .filter(
      (event) =>
        event.event === "fleet.test_open" || event.event === "fleet.test_held",
    );
  const maximum = Math.max(...observed.map((event) => event.count ?? 0));
  expect(maximum).toBe(8);
  expect(observed.every((event) => (event.count ?? 0) <= 8)).toBe(true);
  return maximum;
}

async function verifyFleetListeners(
  ports: r<readonly { publicPort: number; privatePort: number }[]>,
  signal: AbortSignal,
) {
  for (const { publicPort, privatePort } of ports) {
    expect(
      (await fetch(`http://127.0.0.1:${publicPort}/health`, { signal })).status,
    ).toBe(200);
    expect(
      (await fetch(`http://127.0.0.1:${privatePort}/ready`, { signal })).status,
    ).toBe(200);
  }
}

export async function runFleetMigrationScenario(count: number) {
  const started = performance.now();
  const fixture = await makeFleetDb(count);
  const processes: FleetProcess[] = [];
  try {
    for (const seed of [1, 2])
      processes.push(
        spawnFleetApi(
          {
            url: fixture.url,
            root: fixture.root,
            count,
            now: fixture.clock.now(),
            hold: true,
            seed,
          },
          fixture.signal,
        ),
      );
    const ports = await Promise.all(processes.map((process) => process.ready));
    await verifyFleetListeners(ports, fixture.signal);
    const canaries = await assertCanaryFirst(
      fixture.control,
      fixture.ids,
      fixture.signal,
      processes,
    );
    const { killedExitCode, replacement, now } = await killAndRestart(
      { url: fixture.url, root: fixture.root, count, now: fixture.clock.now() },
      fixture.signal,
      processes,
    );
    fixture.clock.set(now);
    processes.push(replacement);
    expect(
      await fixture.control.db
        .selectFrom("tenant_fleet_canaries")
        .select("tenant_id")
        .orderBy("tenant_id")
        .execute(),
    ).toEqual(canaries);
    const maximum = await assertFleetReceipts(
      fixture.control,
      fixture.provider,
      fixture.clock,
      fixture.logger,
      fixture.ids,
      fixture.signal,
      processes,
    );
    createLogger({ service: "test", strict: true }).info(
      "fleet.scenario_leases",
      { count: maximum },
    );
    createLogger({ service: "test", strict: true }).info(
      "fleet.scenario_completed",
      {
        count,
        state: "complete",
        code: String(killedExitCode),
        durationMs: performance.now() - started,
      },
    );
    return {
      count,
      maximum,
      killedExitCode,
      durationMs: performance.now() - started,
    };
  } finally {
    for (const process of processes)
      if (process.child.exitCode === null) process.child.kill("SIGTERM");
    await Promise.allSettled(processes.map((process) => process.exited));
    await fixture.cleanup();
  }
}
