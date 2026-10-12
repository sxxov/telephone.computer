import { expect, test } from "bun:test";
import { runMachineScenario } from "../../support/machine-scenario";
import { checkMachineScenario } from "../../support/machine-scenario-checks";

test("20 worker jobs run on recreated local machines through two API replicas, surviving a killed machine", async () => {
  const result = await runMachineScenario(
    { jobs: 20, tenants: 4, maxMachines: 8 },
    50_000,
  );
  checkMachineScenario(result);
  expect(result.jobs).toHaveLength(20);
}, 60_000);
