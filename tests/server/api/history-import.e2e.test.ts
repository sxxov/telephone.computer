import { test } from "bun:test";
import { runHistoryScenario } from "../../support/history-scenario";
import { checkHistoryScenario } from "../../support/history-scenario-checks";

test("a 2,000-message import resumes after kill -9 of its worker from the last committed window", async () => {
  const input = {
    tenants: 1,
    chatsPerTenant: 1,
    messagesPerChat: 2_000,
    messagesPerWindow: 20,
    maxMachines: 4,
    apiKills: 0,
    seed: 7,
    leaseMs: 1500,
  };
  checkHistoryScenario(await runHistoryScenario(input, 150_000), input);
}, 160_000);
