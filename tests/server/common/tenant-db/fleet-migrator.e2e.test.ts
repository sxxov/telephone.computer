import { expect, test } from "bun:test";
import { runFleetMigrationScenario } from "../../../support/fleet-migration-scenario";

test("20 tenants migrate through two API replicas after SIGKILL and restart", async () => {
  const result = await runFleetMigrationScenario(20);
  expect(result.count).toBe(20);
  expect(result.maximum).toBe(8);
  expect(result.killedExitCode).not.toBe(0);
}, 60_000);
