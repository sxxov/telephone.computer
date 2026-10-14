import { createLlmGateway } from "@server/common/llm/gateway";
import { openAiTransport } from "@server/common/llm/openai";
import { systemClock } from "@server/common/platform/clock";
import { AppError, errorFields } from "@server/common/platform/errors";
import { createLogger } from "@server/common/platform/logger";
import { isAbsolute } from "node:path";
import { createApiClient } from "./adapters/api-client";
import { loadWorkerEnv } from "./env";
import { EXIT, runJob } from "./job";
import {
  API_REQUEST_TIMEOUT_MS,
  API_RETRY_ATTEMPTS,
  API_RETRY_BASE_MS,
  API_RETRY_MAX_MS,
  COMMIT_MIGRATION_RETRY_MS,
  COMMIT_MIGRATION_WAIT_MS,
  HISTORY_JOB_TIME_BUDGET_MS,
} from "./limits";
import type { StepFactory } from "./pipeline";
import { clearScratch } from "./scratch";

/**
 * One process runs one job with `steps` and exits: 0 done (or a history job
 * requeued from its checkpoint), 1 failed, 2 lease lost. Every exit path
 * empties SCRATCH_DIR first (C103); nothing is written outside it.
 */
export async function runWorkerProcess(
  steps: StepFactory,
  historyTimeBudgetMs: number = HISTORY_JOB_TIME_BUDGET_MS,
): Promise<never> {
  const logger = createLogger({ service: "ingest-worker" });
  const stop = new AbortController();
  process.once("SIGTERM", () => stop.abort(new AppError("worker_stopped", {})));
  let code: number = EXIT.failed;
  try {
    const env = loadWorkerEnv(process.env);
    logger.info("worker.started", { jobId: env.JOB_ID });
    const llm = createLlmGateway(
      env.LLM_API_KEY,
      openAiTransport,
      systemClock,
      logger,
      { baseUrl: env.LLM_BASE_URL },
    );
    code = await runJob({
      env,
      api: createApiClient({
        baseUrl: env.API_PRIVATE_URL,
        jobId: env.JOB_ID,
        capability: env.JOB_CAPABILITY,
        policy: {
          timeoutMs: API_REQUEST_TIMEOUT_MS,
          retryAttempts: API_RETRY_ATTEMPTS,
          retryBaseMs: API_RETRY_BASE_MS,
          retryMaxMs: API_RETRY_MAX_MS,
          migrationWaitMs: COMMIT_MIGRATION_WAIT_MS,
          migrationRetryMs: COMMIT_MIGRATION_RETRY_MS,
        },
        logger,
      }),
      logger,
      stopped: stop.signal,
      steps,
      llm,
      historyTimeBudgetMs,
    });
  } catch (error) {
    logger.error("worker.failed", errorFields(error));
  } finally {
    // Cleared even when the rest of the environment was refused.
    const scratch = process.env.SCRATCH_DIR;
    if (scratch !== undefined && isAbsolute(scratch)) {
      try {
        logger.info("worker.scratch_cleared", {
          count: await clearScratch(scratch),
        });
      } catch (error) {
        logger.error("worker.scratch_clear_failed", errorFields(error));
        code = EXIT.failed;
      }
    }
  }
  logger.info("worker.exited", { status: code });
  process.exit(code);
}
