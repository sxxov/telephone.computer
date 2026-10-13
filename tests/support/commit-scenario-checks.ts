import { createLogger } from "@server/common/platform/logger";
import { expect } from "bun:test";
import type { CommitScenarioInput, runCommitScenario } from "./commit-scenario";

type Result = Awaited<ReturnType<typeof runCommitScenario>>;

function counts(values: readonly string[]): Record<string, number> {
  const tally: Record<string, number> = {};
  for (const value of values) tally[value] = (tally[value] ?? 0) + 1;
  return tally;
}

/**
 * Every window committed exactly once and every job succeeded: one receipt
 * per extraction key, each key's memories from a single batch, and the
 * control effects of every window present, whatever was killed on the way.
 */
export function checkCommitScenario(
  result: r<Result>,
  input: r<CommitScenarioInput>,
) {
  expect(result.receipts).toEqual(result.expectedReceipts);
  expect(new Set(result.receipts).size).toBe(input.windows);
  expect(result.memoryBatches.every((key) => key.batches === 1)).toBe(true);
  const windows = result.jobs.filter((job) => job.kind === "window");
  expect(windows).toHaveLength(input.windows);
  expect(result.jobs.filter((job) => job.state !== "succeeded")).toEqual([]);
  // Insert-only targets: a replay after a crash between the batches still flags its window.
  expect(result.replyableTargets).toBe(
    input.windows * Math.floor(input.messagesPerWindow / 2),
  );
  expect(result.apiKills).toHaveLength(input.apiKills);
  expect(result.workerKills.length).toBeGreaterThan(0);
  const logger = createLogger({ service: "test", strict: true });
  logger.info("commit.scenario_completed", {
    count: input.windows,
    durationMs: result.durationMs,
  });
  const tallies = {
    api_kills: counts(result.apiKills.map((kill) => kill.point)),
    worker_kills: counts(result.workerKills.map((kill) => kill.point)),
    answers: result.commits,
  };
  for (const [name, tally] of Object.entries(tallies))
    for (const [kind, count] of Object.entries(tally))
      logger.info(`commit.scenario_${name}`, { kind, count });
  logger.info("commit.scenario_retried_jobs", {
    count: windows.filter((job) => job.attempt > 1).length,
  });
}
