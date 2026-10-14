import type { CommitJobResult } from "@common/contracts/http/internal/commit";
import { SchemaMigrating } from "@common/contracts/http/internal/jobs";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { retry } from "@server/common/platform/retry";

/**
 * A commit answered 503 `schema_migrating`: the job's tenant is behind the
 * API's write schema and its migration is queued (P3-09). `retryAfterMs` is
 * the API's Retry-After, when it sent one of a second or more.
 */
export type MigrationWait = {
  kind: "schema_migrating";
  retryAfterMs: number | undefined;
};

export type MigrationWaitPolicy = {
  /** How long one commit waits for its tenant's migration in all. */
  waitMs: number;
  /** The wait between commits when an answer carries no usable Retry-After. */
  retryMs: number;
  clock: Clock;
  /** Waits between commits; `retry`'s abortable timer when omitted. */
  sleep?: (ms: number, signal: r<AbortSignal>) => Promise<void>;
};
type Log = { logger: ReturnType<typeof createLogger>; jobId: string };

// delay-seconds, the form the API sends (RFC 9110); it never sends a date.
const DELAY_SECONDS = /^[0-9]{1,7}$/;

function retryAfterMs(headers: Headers): number | undefined {
  const value = headers.get("retry-after")?.trim();
  if (value === undefined || !DELAY_SECONDS.test(value)) return undefined;
  const seconds = Number(value);
  return seconds > 0 ? seconds * 1000 : undefined;
}

/**
 * Whether a 503 says the tenant is migrating. Any other 503 (an unreachable
 * tenant, a proxy, a replica going down) is not, and keeps the API retry
 * policy.
 */
export async function migrationWait(
  response: Response,
): Promise<MigrationWait | undefined> {
  if (response.status !== 503) return undefined;
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    // A proxy's 503 carries no JSON body.
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  return SchemaMigrating.allows(body)
    ? { kind: "schema_migrating", retryAfterMs: retryAfterMs(response.headers) }
    : undefined;
}

/** Thrown only inside `retry`, so a migrating tenant's commit is sent again after its wait. */
class StillMigrating extends Error {
  readonly delayMs: number;

  constructor(delayMs: number) {
    super("schema_migrating");
    this.name = "StillMigrating";
    this.delayMs = delayMs;
  }
}

/**
 * Sends a commit until its tenant has migrated (P3-12): each
 * `schema_migrating` answer waits the API's Retry-After, within
 * `policy.waitMs` in all, while the job's heartbeat renews its lease. The
 * signal ends a wait at once (the heartbeat found the lease lost, or the
 * worker stopped); a lease the API saw lost first answers `lost`. Once the
 * bound is spent, the last `schema_migrating` answer is returned.
 */
export async function waitOutMigration(
  send: () => Promise<CommitJobResult | MigrationWait>,
  policy: r<MigrationWaitPolicy>,
  log: r<Log>,
  signal: AbortSignal,
): Promise<CommitJobResult | MigrationWait> {
  const started = policy.clock.now();
  let attempt = 0;
  const answer = await retry(
    async () => {
      attempt += 1;
      const sent = await send();
      if (sent.kind !== "schema_migrating") return sent;
      const left = policy.waitMs - (policy.clock.now() - started);
      if (left <= 0) return sent;
      const delayMs = Math.min(sent.retryAfterMs ?? policy.retryMs, left);
      log.logger.info("worker.commit_migration_wait", {
        jobId: log.jobId,
        attempt,
        durationMs: delayMs,
      });
      throw new StillMigrating(delayMs);
    },
    {
      // The time bound ends the waits; each is at least a second (or `retryMs`) until the last.
      attempts: Number.MAX_SAFE_INTEGER,
      baseMs: 0,
      maxMs: 0,
      isRetryable: (error) => error instanceof StillMigrating,
      retryAfterMs: (error) =>
        error instanceof StillMigrating ? error.delayMs : undefined,
      signal,
      ...(policy.sleep === undefined ? {} : { sleep: policy.sleep }),
    },
  );
  if (answer.kind === "schema_migrating")
    log.logger.warn("worker.commit_migration_wait_exceeded", {
      jobId: log.jobId,
      count: attempt,
      durationMs: policy.clock.now() - started,
    });
  return answer;
}
