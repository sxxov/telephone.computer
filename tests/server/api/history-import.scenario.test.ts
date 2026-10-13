import { expect, test } from "bun:test";
import { runHistoryScenario } from "../../support/history-scenario";
import { checkHistoryScenario } from "../../support/history-scenario-checks";

test("history-20000: 20,000 messages in 8 chats of 4 tenants import through seeded kill -9 of workers and API replicas and time-budget yields, each window committed once", async () => {
  const input = {
    tenants: 4,
    chatsPerTenant: 2,
    messagesPerChat: 2_500,
    messagesPerWindow: 20,
    maxMachines: 8,
    apiKills: 4,
    seed: 2026,
    leaseMs: 1500,
    historyBudgetMs: 2000,
  };
  const result = await runHistoryScenario(input, 870_000);
  checkHistoryScenario(result, input);
  // The time budget made jobs yield and resume, not run each range in one lease.
  expect(result.jobs.some((job) => job.attempt > 2)).toBe(true);
}, 900_000);
