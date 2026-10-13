import { test } from "bun:test";
import { runCommitScenario } from "../../support/commit-scenario";
import { checkCommitScenario } from "../../support/commit-scenario-checks";

test("commit-2000: 2,000 windows from 20 tenants, with seeded kill -9 of API replicas and workers and a fake model that answers differently every call, are each committed exactly once", async () => {
  const input = {
    windows: 2000,
    tenants: 20,
    chatsPerTenant: 5,
    messagesPerWindow: 4,
    maxMachines: 16,
    apiKills: 12,
    seed: 2026,
    leaseMs: 1500,
  };
  checkCommitScenario(await runCommitScenario(input, 870_000), input);
}, 900_000);
