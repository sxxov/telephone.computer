import { openControlDb } from "@server/common/control-db/client";
import { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import { readLines } from "./api-process";
import { createManualClock } from "./clock";
import { createSeededJobRandom, makeJobRegistry } from "./job-fixture";

const options = type({
  url: "string",
  owner: "string",
  mode: "'drain' | 'hold'",
  now: "string.integer.parse",
}).assert({
  url: process.argv[2],
  owner: process.argv[3],
  mode: process.argv[4],
  now: process.argv[5],
});
const logger = createLogger({ service: "test", strict: true });
const clock = createManualClock(options.now);
const signal = new AbortController().signal;
const start = Promise.withResolvers<void>();

try {
  const control = await openControlDb({ url: options.url, logger });
  try {
    const jobs = createJobLifecycle(
      control,
      makeJobRegistry(),
      {
        limits: {
          maxQueuedJobs: 5000,
          reapBatchSize: 100,
          retryBaseMs: 5,
          retryMaxMs: 100,
          claimOffsetMax: 8,
          enqueueBatchSize: 100,
          migrationConcurrency: 8,
        },
        random: createSeededJobRandom(
          Number(options.owner.split("-").at(-1)) + 1,
        ),
      },
      clock,
      logger,
    );
    const input = readLines(Bun.stdin.stream(), (line) => {
      if (line !== "start") throw new Error("Unknown job claimer command");
      start.resolve();
    });
    void input.catch((error: unknown) => start.reject(error));
    process.stdout.write(`${JSON.stringify({ event: "job.process_ready" })}\n`);
    await start.promise;
    let completed = 0;
    while (true) {
      const job = await jobs.claim(
        {
          kinds: ["migrate_tenant"],
          owner: options.owner,
          leaseMs: 100,
        },
        signal,
      );
      if (job === null) break;
      process.stdout.write(
        `${JSON.stringify({
          event: "job.process_claimed",
          jobId: job.id,
          owner: job.lease_owner,
          leaseGeneration: job.lease_generation,
          startedAt: clock.now(),
          expiresAt: job.lease_expires_at,
        })}\n`,
      );
      if (options.mode === "hold") {
        await input;
        throw new Error("Held claimer must be killed before its input closes");
      }
      const result = await jobs.complete(
        {
          jobId: job.id,
          owner: options.owner,
          leaseGeneration: job.lease_generation,
          resultSummary: { processedCount: 1 },
          effects: [
            control.db
              .insertInto("usage_ledger")
              .values({
                job_id: job.id,
                attempt: job.attempt,
                task: "extract_window",
                group_id: null,
                tenant_id: job.tenant_id,
                model: "gpt-6-luna",
                input_tokens: 0,
                output_tokens: 0,
                reasoning_tokens: 0,
                cached_tokens: 0,
                cost_micros: 0,
                usage_known: 1,
                reserved_cost_micros: 0,
                created_at: clock.now(),
              })
              .compile(),
          ],
        },
        signal,
      );
      if (result.kind !== "ok")
        throw new Error("Claimed job lost its unexpired lease");
      completed += 1;
      process.stdout.write(
        `${JSON.stringify({
          event: "job.process_completed",
          jobId: job.id,
          owner: options.owner,
          leaseGeneration: job.lease_generation,
        })}\n`,
      );
    }
    await input;
    process.stdout.write(
      `${JSON.stringify({ event: "job.process_finished", count: completed })}\n`,
    );
  } finally {
    await control.close();
  }
  process.exit(0);
} catch (error) {
  logger.error("job.process_failed", errorFields(error));
  process.exit(1);
}
