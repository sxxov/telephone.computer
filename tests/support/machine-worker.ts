// A stand-in worker for machine tests until P2-02 builds the real one. It reports
// each boot to the evidence server, leaves a scratch marker behind on purpose (only
// the platform recreate may remove it) and, given a control DB, claims and completes
// its job with the jobs library directly, because no claim route exists yet.
import { openControlDb } from "@server/common/control-db/client";
import { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { type } from "arktype";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createFileClock } from "./file-clock";
import { createSeededJobRandom, makeJobRegistry } from "./job-fixture";

const Env = type({
  BOOT_ID: "string > 0",
  SCRATCH_DIR: "string > 0",
  EVIDENCE_URL: "string > 0",
  "JOB_ID?": "string > 0",
  "HOLD_DIR?": "string > 0",
  "CONTROL_DB_URL?": "string > 0",
  "MACHINE_CLOCK_FILE?": "string > 0",
  "JOB_LEASE_MS?": "string.integer.parse",
});
const env = Env.assert(process.env);
const logger = createLogger({
  service: "worker",
  strict: true,
  sink: (line: string) => {
    if (line.includes('"level":"error"')) process.stderr.write(line);
  },
});
const signal = new AbortController().signal;

async function report(body: r<Record<string, unknown>>) {
  const response = await fetch(env.EVIDENCE_URL, {
    method: "POST",
    body: JSON.stringify({
      ...body,
      bootId: env.BOOT_ID,
      pid: process.pid,
      at: performance.timeOrigin + performance.now(),
    }),
  });
  if (response.status !== 204) throw new Error("Evidence report refused");
}

function hold(): Promise<never> {
  // The interval keeps the process alive until the test kills it.
  setInterval(() => undefined, 1 << 30);
  return new Promise<never>(() => undefined);
}

async function runJob(jobId: string, held: boolean) {
  if (env.CONTROL_DB_URL === undefined || env.MACHINE_CLOCK_FILE === undefined)
    throw new Error("A job run needs the control DB and the shared clock");
  const control = await openControlDb({ url: env.CONTROL_DB_URL, logger });
  try {
    const clock = createFileClock(env.MACHINE_CLOCK_FILE);
    const jobs = createJobLifecycle(
      control,
      makeJobRegistry(),
      {
        limits: {
          maxQueuedJobs: 5000,
          reapBatchSize: 100,
          retryBaseMs: 5,
          retryMaxMs: 100,
          claimOffsetMax: 0,
          enqueueBatchSize: 100,
          migrationConcurrency: 8,
        },
        random: createSeededJobRandom(process.pid),
      },
      clock,
      logger,
    );
    const machine = await control.db
      .selectFrom("worker_machines")
      .select("machine_id")
      .where("job_id", "=", jobId)
      .where("state", "=", "assigned")
      .executeTakeFirst();
    if (machine === undefined) {
      await report({ event: "unclaimed", jobId, state: "unassigned" });
      return 1;
    }
    const live = await control.db
      .selectFrom("worker_machines")
      .select(({ fn }) => fn.countAll<number>().as("count"))
      .where("destroyed_at", "is", null)
      .executeTakeFirstOrThrow();
    const claimed = await jobs.claimById(
      {
        jobId,
        machineId: machine.machine_id,
        leaseMs: env.JOB_LEASE_MS ?? 100,
      },
      signal,
    );
    if (claimed.kind !== "claimed") {
      await report({ event: "unclaimed", jobId, state: claimed.kind });
      return 1;
    }
    const fields = {
      jobId,
      machineId: machine.machine_id,
      attempt: claimed.job.attempt,
    };
    await report({ event: "claimed", ...fields, liveRows: Number(live.count) });
    if (held && claimed.job.attempt === 1) {
      await report({ event: "holding", ...fields });
      await hold();
    }
    // Sent before the commit: once the job is complete its machine may be
    // recreated at once, which kills this process before a later report.
    await report({ event: "completing", ...fields });
    const result = await jobs.complete(
      {
        jobId,
        owner: machine.machine_id,
        leaseGeneration: claimed.job.lease_generation,
        resultSummary: { processedCount: 1 },
      },
      signal,
    );
    await report({ event: "completed", ...fields, state: result.kind });
    return 0;
  } finally {
    await control.close();
  }
}

try {
  const markerPath = join(env.SCRATCH_DIR, "marker");
  const marker = existsSync(markerPath)
    ? readFileSync(markerPath, "utf8")
    : null;
  writeFileSync(markerPath, env.JOB_ID ?? env.BOOT_ID);
  await report({
    event: "booted",
    ...(env.JOB_ID === undefined ? {} : { jobId: env.JOB_ID }),
    marker,
    envKeys: Object.keys(process.env).sort(),
  });
  const held =
    env.HOLD_DIR !== undefined &&
    env.JOB_ID !== undefined &&
    existsSync(join(env.HOLD_DIR, env.JOB_ID));
  if (env.JOB_ID !== undefined && env.CONTROL_DB_URL !== undefined)
    process.exit(await runJob(env.JOB_ID, held));
  if (held) await hold();
  process.exit(0);
} catch (error) {
  process.stderr.write(
    `${JSON.stringify({ event: "worker.test_failed", ...errorFields(error), message: String(error) })}\n`,
  );
  process.exit(1);
}
