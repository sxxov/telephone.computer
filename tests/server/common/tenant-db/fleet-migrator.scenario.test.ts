import { expect, test } from "bun:test";
import { runFleetMigrationScenario } from "../../../support/fleet-migration-scenario";

test("tenant-fleet-1000: canary-first migration survives API SIGKILL and restart", async () => {
  const result = await runFleetMigrationScenario(1000);
  expect(result.count).toBe(1000);
  expect(result.maximum).toBe(8);
  expect(result.killedExitCode).not.toBe(0);
}, 180_000);
