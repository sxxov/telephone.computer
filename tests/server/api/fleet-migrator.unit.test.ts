import { startFleetMigrator } from "@server/api/schedulers/fleet-migrator";
import type { createTenantFleetQueries } from "@server/common/control-db/queries/tenant-fleet";
import { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import { expect, test } from "bun:test";

const FleetLog = type({ event: "string", "state?": "string" });

test("a tick during a fleet sweep runs one more sweep after it", async () => {
  const states: string[] = [];
  const completed = Promise.withResolvers<void>();
  const logger = createLogger({
    service: "api",
    strict: true,
    sink: (line: string) => {
      const record = FleetLog.assert(JSON.parse(line));
      if (record.event !== "fleet.migration" || record.state === undefined)
        return;
      states.push(record.state);
      if (record.state === "complete") completed.resolve();
    },
  });
  const firstRead = Promise.withResolvers<void>();
  let sweeps = 0;
  let reads = 0;
  const queries: ReturnType<typeof createTenantFleetQueries> = {
    initialize: async () => {
      sweeps += 1;
    },
    advance: async () => {
      reads += 1;
      if (reads > 1)
        return { phase: "complete", canaryCount: 1, failedCount: 0 };
      // The first sweep reads the fleet before the last tenant records its version.
      await firstRead.promise;
      return { phase: "remainder", canaryCount: 1, failedCount: 0 };
    },
    page: async () => [],
    recordVersion: async () => undefined,
  };
  const ticks = new EventTarget();
  const controller = new AbortController();
  const migrator = startFleetMigrator(
    queries,
    { enqueueMany: async () => [] },
    2,
    { concurrency: 8, enqueueBatchSize: 100, canaryPercent: 1 },
    ticks,
    controller.signal,
    logger,
  );
  try {
    const first = migrator.sweep();
    ticks.dispatchEvent(new Event("tick"));
    firstRead.resolve();
    await first;
    expect(sweeps).toBe(2);
    await completed.promise;
    expect(states).toEqual(["remainder", "complete"]);
    expect(reads).toBe(2);
  } finally {
    await migrator.stop();
  }
});
