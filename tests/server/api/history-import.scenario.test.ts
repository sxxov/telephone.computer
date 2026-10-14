import { expect, test } from "bun:test";
import { runHistoryScenario } from "../../support/history-scenario";
import { checkHistoryScenario } from "../../support/history-scenario-checks";
import {
  checkIngestScenario,
  scenarioSummary,
} from "../../support/ingest-scenario-checks";
import { runIngestScenario } from "../../support/ingest-scenario";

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

// Phase 2 exit (P2-09): a synthetic WhatsApp-shaped history streamed by a fake
// source to production workers on local machines, a nondeterministic fake
// model, seeded kill -9 of workers and API replicas, the production queue
// limit; no cap is hit, every window is committed exactly once, and every job
// attempt runs on a machine recreated for it.
test("ingest-50000: 50,000 WhatsApp-shaped messages import end to end through fake source, fake Fly and a nondeterministic fake model with seeded kills, each window committed once on recreated machines", async () => {
  const input = {
    seed: 2026,
    tenants: 8,
    chatsPerTenant: 8,
    messages: 50_000,
    maxMachines: 8,
    apiKills: 4,
    workerKills: true,
    leaseMs: 1500,
    historyBudgetMs: 3000,
    llm: { kind: "fake" as const },
    countRoundTrips: true,
    checkLeaks: true,
  };
  const result = await runIngestScenario(input, 1_700_000);
  const machines = checkIngestScenario(result, input);
  expect(result.plan.counts.messages).toBe(50_000);
  // Yields and kills made jobs resume, and some replays met their receipts.
  expect(machines.resumed).toBeGreaterThan(0);
  expect(result.commits.committed ?? 0).toBeLessThanOrEqual(
    result.plan.windows,
  );
  // The run's numbers, for the ledger (no message content: counts and times only).
  process.stdout.write(
    `${JSON.stringify(scenarioSummary(result, machines))}\n`,
  );
}, 1_800_000);
