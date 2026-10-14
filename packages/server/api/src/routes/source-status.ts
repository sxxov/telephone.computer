import {
  SourceStatusParams,
  SourceStatusRequest,
  type InvalidSourceStatusRequest,
  type SourceStatusResult,
} from "@common/contracts/http/source-status";
import type { createWindowQueries } from "@server/common/control-db/queries/windows";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { readCommittedSources } from "@server/common/tenant-db/queries/sources";
import { ArkErrors, type } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";
import { onTenant, type TenantPool } from "../commit/tenant";

type StatusDeps = {
  windows: Pick<ReturnType<typeof createWindowQueries>, "statusScope">;
  tenants: Pick<TenantPool, "read">;
  clock: Clock;
  logger: ReturnType<typeof createLogger>;
};
type StatusInput = {
  tenantId: string;
  deviceId: string;
  chatKey: string;
  messages: SourceStatusRequest["messages"];
};

const StatusAction = type({
  "+": "reject",
  params: SourceStatusParams,
  query: { "+": "reject" },
  body: SourceStatusRequest,
});
const invalidRequest: r<InvalidSourceStatusRequest> = {
  kind: "invalid_request",
};
const status = {
  status: 200,
  upload_lock_required: 409,
  tenant_unavailable: 503,
  device_registration_required: 409,
  unauthenticated: 401,
} satisfies Record<SourceStatusResult["kind"], ContentfulStatusCode>;

async function statusInput(context: Context<ApiEnvironment>) {
  let body: unknown;
  try {
    body = JSON.parse(await context.req.text());
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const entries = Object.entries(context.req.queries());
  if (entries.some(([, values]) => values.length !== 1)) return undefined;
  const input = StatusAction({
    params: context.req.param(),
    query: Object.fromEntries(
      entries.map(([key, values]) => [key, values[0]!]),
    ),
    body,
  });
  return input instanceof ArkErrors ? undefined : input;
}

/** The lock holder's answer: each revision's state, read from the owner's tenant DB. */
async function readStatus(
  deps: r<StatusDeps>,
  input: r<StatusInput>,
  requestId: string,
  signal: AbortSignal,
): Promise<SourceStatusResult> {
  const { tenantId, chatKey, messages } = input;
  const scope = await deps.windows.statusScope({
    tenantId,
    chatKey,
    deviceId: input.deviceId,
    now: deps.clock.now(),
  });
  if (!scope.holder) return { kind: "upload_lock_required" };
  // A tenant DB not provisioned yet has had nothing committed to it.
  if (!scope.tenantReady)
    return { kind: "status", committed: messages.map(() => false) };
  const read = await onTenant(
    () =>
      deps.tenants.read(tenantId, signal, (db) =>
        readCommittedSources(db, chatKey, messages),
      ),
    deps.logger,
    { requestId, tenantId },
  );
  if (read.kind === "tenant_unavailable") return read;
  return { kind: "status", committed: read.value };
}

/**
 * `POST /v2/chats/{chatKey}/source-status` (M3b): the device holding the
 * chat's upload lock learns which of its candidate source message revisions
 * the owner's tenant already holds, so it plans only the rest. Ids in,
 * booleans out; the request is bounded by `MAX_SOURCE_STATUS_MESSAGES`.
 */
export function createSourceStatusRoutes(
  deps: r<StatusDeps>,
  policy: r<{ tenantRetryAfterSeconds: number }>,
) {
  const routes = new Hono<ApiEnvironment>();
  routes.post("/:chatKey/source-status", async (context) => {
    const started = performance.now();
    const input = await statusInput(context);
    if (input === undefined) return context.json(invalidRequest, 400);
    const actor = context.get("actor");
    const requestId = context.get("requestId");
    const result: SourceStatusResult =
      actor.deviceId === null
        ? { kind: "device_registration_required" }
        : await readStatus(
            deps,
            {
              tenantId: actor.userId,
              deviceId: actor.deviceId,
              chatKey: input.params.chatKey,
              messages: input.body.messages,
            },
            requestId,
            context.req.raw.signal,
          );
    deps.logger.info("source.status_read", {
      requestId,
      state: result.kind,
      count:
        result.kind === "status"
          ? result.committed.filter((committed) => committed).length
          : 0,
      durationMs: Math.round(performance.now() - started),
    });
    if (result.kind === "tenant_unavailable")
      context.header("retry-after", String(policy.tenantRetryAfterSeconds));
    return context.json(result, status[result.kind]);
  });
  return routes;
}
