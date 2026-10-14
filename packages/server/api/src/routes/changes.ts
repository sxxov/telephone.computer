import {
  ChangesPage,
  type ChangesResult,
  type InvalidChangesRequest,
} from "@common/contracts/http/changes";
import type { ControlDb } from "@server/common/control-db/client";
import { readChanges } from "@server/common/control-db/queries/changes";
import type { createLogger } from "@server/common/platform/logger";
import type { createRegistry } from "@server/common/platform/metrics";
import { ArkErrors } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";

type ChangesAnswer =
  Exclude<ChangesResult, { kind: "unauthenticated" }> | InvalidChangesRequest;

const invalidRequest: r<InvalidChangesRequest> = { kind: "invalid_request" };
const status = {
  changes: 200,
  reset: 200,
  invalid_request: 400,
} satisfies Record<ChangesAnswer["kind"], ContentfulStatusCode>;

/** The query string as one value per key, or invalid when a key repeats. */
function readPage(context: Context<ApiEnvironment>) {
  const entries = Object.entries(context.req.queries());
  if (entries.some(([, values]) => values.length !== 1)) return undefined;
  const page = ChangesPage(
    Object.fromEntries(entries.map(([key, values]) => [key, values[0]])),
  );
  return page instanceof ArkErrors ? undefined : page;
}

/**
 * `GET /v2/changes?after=&limit=`: one page of the caller's change feed
 * (C120), one control-DB read authorized by the session's user. Devices read
 * it at start, on return to the foreground and when a push rings.
 */
export function createChangesRoutes(
  control: ControlDb,
  logger: r<ReturnType<typeof createLogger>>,
  registry: ReturnType<typeof createRegistry>,
) {
  const reads = registry.counter("change_feed_reads_total", ["kind"]);
  const entries = registry.counter("change_feed_entries_read_total");
  for (const kind of Object.keys(status)) reads.inc(0, { kind });
  const routes = new Hono<ApiEnvironment>();
  routes.get("/changes", async (context) => {
    const page = readPage(context);
    const result: r<ChangesAnswer> =
      page === undefined
        ? invalidRequest
        : await readChanges(control, context.get("actor").userId, page);
    const count = result.kind === "changes" ? result.items.length : 0;
    reads.inc(1, { kind: result.kind });
    entries.inc(count);
    logger.info("changes.read", {
      requestId: context.get("requestId"),
      kind: result.kind,
      count,
    });
    return context.json(result, status[result.kind]);
  });
  return routes;
}
