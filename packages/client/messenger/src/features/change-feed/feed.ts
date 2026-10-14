import { ChangesPage, ChangesResult } from "@common/contracts/http/changes";
import { ArkErrors } from "arktype";
import { ApiError, type ApiClient, type ApiRoute } from "../../api/client";
import type { FeedChange } from "./apply";
import type { CursorStore, FeedScope } from "./cursors";

/** `GET /v2/changes` after a cursor; without one the API answers `reset`. */
function changesRoute(
  after: string | null,
): ApiRoute<undefined, typeof ChangesResult> {
  return {
    method: "GET",
    path:
      after === null
        ? "/v2/changes"
        : `/v2/changes?after=${encodeURIComponent(after)}`,
    request: null,
    response: ChangesResult,
  };
}

/** The stored cursor if a request may carry it; otherwise none, so the API answers `reset`. */
function sendableCursor(stored: string | null): string | null {
  return stored === null || ChangesPage({ after: stored }) instanceof ArkErrors
    ? null
    : stored;
}

/**
 * A signal that aborts after `ms`. React Native's AbortSignal has no
 * `timeout`, so a timer aborts a controller; `clear` stops it.
 */
function deadline(ms: number): { signal: AbortSignal; clear: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

type FeedReaderOptions = {
  readonly client: ApiClient;
  readonly cursors: CursorStore;
  readonly scope: r<FeedScope>;
  /** How long one page may take before the read stops. */
  readonly pageTimeoutMs: number;
  /** Acts on one page; `signed_out` ends the read without moving the cursor. */
  readonly apply: (change: r<FeedChange>) => Promise<"applied" | "signed_out">;
};

async function readPage(
  options: FeedReaderOptions,
  after: string | null,
): Promise<r<ChangesResult> | null> {
  const timer = deadline(options.pageTimeoutMs);
  try {
    const result = await options.client.call(
      changesRoute(after),
      undefined,
      timer.signal,
    );
    // The client has already signed out or asked for an update.
    if (result.kind === "unauthenticated" || result.kind === "upgrade_required")
      return null;
    if (result.kind === "unsupported" || result.status !== 200)
      throw new ApiError("invalid_response", result.status);
    return result.body;
  } finally {
    timer.clear();
  }
}

/**
 * Reads the feed from the stored cursor until it is caught up. Each page is
 * applied, then its cursor stored, so a read that stops is taken up again
 * from the last page it applied and an entry is never skipped.
 */
async function readFeed(options: FeedReaderOptions): Promise<void> {
  let after = sendableCursor(await options.cursors.read(options.scope));
  for (;;) {
    const page = await readPage(options, after);
    if (page === null || page.kind === "unauthenticated") return;
    const change: FeedChange =
      page.kind === "reset"
        ? { kind: "reset" }
        : { kind: "changes", items: page.items };
    if ((await options.apply(change)) === "signed_out") return;
    await options.cursors.write(options.scope, page.cursor);
    if (page.kind === "reset" || !page.more) return;
    // A page that leaves the cursor where it was would be read forever.
    if (page.cursor === after) throw new ApiError("invalid_response", 200);
    after = page.cursor;
  }
}

/**
 * This phone's reader of one account's change feed (C120). It reads at
 * start, on return to the foreground and when a push rings; reads never
 * overlap, so the cursor only moves forward. A request to read while one
 * runs is answered by one more read after it, which sees what the request
 * was for.
 */
export class ChangeFeed {
  readonly #options: FeedReaderOptions;
  #running: Promise<void> | null = null;
  #again = false;

  constructor(options: FeedReaderOptions) {
    this.#options = options;
  }

  read(): Promise<void> {
    if (this.#running !== null) {
      this.#again = true;
      return this.#running;
    }
    const run = async (): Promise<void> => {
      try {
        do {
          this.#again = false;
          await readFeed(this.#options);
        } while (this.#again);
      } finally {
        this.#running = null;
      }
    };
    this.#running = run();
    return this.#running;
  }
}
