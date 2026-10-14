import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import { runInvalidationScenario } from "../../support/suggestion-invalidation";

const GROUPS = 50;

test("50 groups share one owner's memories; an edit killed between its batches removes only the rows citing the memory once the reaper repairs it", async () => {
  const run = await runInvalidationScenario(GROUPS);
  expect(run.killed.signal).toBe("SIGKILL");
  // The tenant batch landed with its outbox row and the mark; the control batch did not.
  expect(run.afterKill).toEqual({
    groups: [...run.all].sort(),
    marked: ["tenant-1"],
    applyJobs: [],
    outbox: [run.edited],
  });
  expect(run.citing.length).toBeGreaterThan(0);
  expect(run.citing.length).toBeLessThan(GROUPS);
  // Only the rows citing the edited memory are gone; every other group's row survives.
  expect(run.repaired).toEqual({
    groups: run.all.filter((group) => !run.citing.includes(group)).sort(),
    marked: [],
    applyJobs: ["succeeded"],
    outbox: [],
  });
  expect(run.markers).toEqual([
    { owner_tenant_id: "tenant-1", memory_id: run.edited },
  ]);
  createLogger({ service: "test", strict: true }).info(
    "suggestion.invalidation_repaired",
    {
      count: GROUPS,
      durationMs: run.durationMs,
    },
  );
}, 120_000);
