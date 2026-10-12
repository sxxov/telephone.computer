import { expect, test } from "bun:test";
import { runMachineScenario } from "../../support/machine-scenario";
import { checkMachineScenario } from "../../support/machine-scenario-checks";

test("machine-pool-200: 200 worker jobs across 20 tenants on at most 8 recreated machines, two replicas, a killed machine", async () => {
  const result = await runMachineScenario(
    { jobs: 200, tenants: 20, maxMachines: 8 },
    280_000,
  );
  checkMachineScenario(result);
  expect(result.jobs).toHaveLength(200);
}, 300_000);
