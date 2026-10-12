import { AppError } from "./errors";
import { createLogger } from "./logger";
import {
  SQLITE_WRITE_ATTEMPTS,
  SQLITE_WRITE_BASE_MS,
  SQLITE_WRITE_MAX_MS,
} from "./limits";
import { retry } from "./retry";

const logger = createLogger({ service: "platform" });

// libSQL sends these over HTTP through `fetch`; its WebSocket transport takes no fetch, so a deadline cannot reach it.
const FETCH_SCHEMES: ReadonlySet<string> = new Set(["libsql", "https", "http"]);

type RecoveryOptions = {
  recover: () => Promise<void>;
  signal: AbortSignal;
  logger?: Pick<ReturnType<typeof createLogger>, "warn">;
  random?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  attempts?: number;
  baseMs?: number;
  maxMs?: number;
};

// libSQL reports SQLite's extended codes, so SQLITE_BUSY_SNAPSHOT (a connection whose stale
// read snapshot cannot become a write) is busy too.
const BUSY_CODES: ReadonlySet<unknown> = new Set([
  "SQLITE_BUSY",
  "SQLITE_BUSY_RECOVERY",
  "SQLITE_BUSY_SNAPSHOT",
  "SQLITE_BUSY_TIMEOUT",
  "Busy",
  "BusySnapshot",
]);

function busyCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const values = [
    "code" in error ? error.code : undefined,
    "name" in error ? error.name : undefined,
  ];
  for (const value of values) {
    if (typeof value === "string" && BUSY_CODES.has(value)) return value;
  }
  if (
    "message" in error &&
    typeof error.message === "string" &&
    /\bconflict\b/i.test(error.message)
  )
    return "conflict";
  return undefined;
}

export function isBusy(error: unknown): boolean {
  return busyCode(error) !== undefined;
}

// Whether a libSQL client for `url` sends its requests through `fetch`; local files do not.
export function libsqlUsesFetch(url: string): boolean {
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(url)?.[1]?.toLowerCase();
  if (scheme === undefined || scheme === "file") return false;
  if (!FETCH_SCHEMES.has(scheme))
    throw new RangeError("Remote libSQL URLs must be libsql, https or http");
  return true;
}

export function writeWithRecovery<T>(
  fn: r<() => Promise<T>>,
  options: r<RecoveryOptions>,
): Promise<T> {
  let attempt = 0;
  let retryCode: string | undefined;
  let recoveryCode: string | undefined;
  return retry(
    async () => {
      attempt++;
      if (retryCode !== undefined) {
        if (recoveryCode !== undefined) await options.recover();
        options.signal.throwIfAborted();
        (options.logger ?? logger).warn("sqlite.write_retry", {
          attempt,
          code: retryCode,
        });
        retryCode = undefined;
        recoveryCode = undefined;
      }
      return fn();
    },
    {
      attempts: options.attempts ?? SQLITE_WRITE_ATTEMPTS,
      baseMs: options.baseMs ?? SQLITE_WRITE_BASE_MS,
      maxMs: options.maxMs ?? SQLITE_WRITE_MAX_MS,
      signal: options.signal,
      ...(options.random === undefined ? {} : { random: options.random }),
      ...(options.sleep === undefined ? {} : { sleep: options.sleep }),
      isRetryable: (error) => {
        retryCode = busyCode(error);
        recoveryCode =
          error instanceof AppError && error.code === "conflict"
            ? undefined
            : retryCode;
        return retryCode !== undefined;
      },
    },
  );
}
