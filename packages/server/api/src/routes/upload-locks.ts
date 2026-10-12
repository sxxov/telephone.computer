import {
  UploadLockParams,
  AcquireUploadLock,
  ChangeUploadLock,
  type AcquireUploadLockResult,
  type RenewUploadLockResult,
  type ReleaseUploadLockResult,
  type InvalidUploadLockRequest,
} from "@common/contracts/http/upload-locks";
import type { ControlDb } from "@server/common/control-db/client";
import { createUploadLockQueries } from "@server/common/control-db/queries/upload-locks";
import type { Clock } from "@server/common/platform/clock";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors, type, type Type } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";

const AcquireAction = type({
  "+": "reject",
  params: UploadLockParams,
  query: AcquireUploadLock,
  body: AcquireUploadLock,
});
const ChangeAction = AcquireAction.merge({ body: ChangeUploadLock });
const invalidRequest: r<InvalidUploadLockRequest> = { kind: "invalid_request" };
const acquireStatus = {
  granted: 200,
  chat_upload_locked: 409,
  not_entitled: 403,
  unknown_chat: 404,
  device_registration_required: 409,
  unauthenticated: 401,
} satisfies Record<AcquireUploadLockResult["kind"], ContentfulStatusCode>;
const renewStatus = {
  ok: 200,
  lost: 409,
  not_entitled: 403,
  unknown_chat: 404,
  device_registration_required: 409,
  unauthenticated: 401,
} satisfies Record<RenewUploadLockResult["kind"], ContentfulStatusCode>;
const releaseStatus = {
  ok: 200,
  lost: 409,
  device_registration_required: 409,
  unauthenticated: 401,
} satisfies Record<ReleaseUploadLockResult["kind"], ContentfulStatusCode>;

function lockResult(
  context: Context<ApiEnvironment>,
  logger: r<ReturnType<typeof createLogger>>,
  result: r<{ kind: string }>,
  status: ContentfulStatusCode,
): Response {
  logger.info("upload.lock_request", {
    requestId: context.get("requestId"),
    kind: result.kind,
  });
  return context.json(result, status);
}

async function lockInput<S extends Type>(
  context: Context<ApiEnvironment>,
  logger: r<ReturnType<typeof createLogger>>,
  schema: S,
): Promise<S["infer"] | Response> {
  const text = await context.req.text();
  let body: unknown = {};
  try {
    if (text.length !== 0) body = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError)
      return lockResult(context, logger, invalidRequest, 400);
    throw error;
  }
  const entries = Object.entries(context.req.queries());
  if (entries.some(([, values]) => values.length !== 1))
    return lockResult(context, logger, invalidRequest, 400);
  const result = schema({
    params: context.req.param(),
    query: Object.fromEntries(
      entries.map(([key, values]) => [key, values[0]!]),
    ),
    body,
  });
  return result instanceof ArkErrors
    ? lockResult(context, logger, invalidRequest, 400)
    : result;
}

export function createUploadLocksRoutes(
  control: ControlDb,
  clock: Clock,
  logger: r<ReturnType<typeof createLogger>>,
  ttlMs: number,
) {
  const locks = createUploadLockQueries(control, clock, { ttlMs });
  const routes = new Hono<ApiEnvironment>();
  routes.post("/:chatKey/upload-lock", async (context) => {
    const input = await lockInput(context, logger, AcquireAction);
    if (input instanceof Response) return input;
    const actor = context.get("actor");
    const result = await locks.acquire(
      actor.userId,
      actor.sessionId,
      actor.deviceId,
      input.params.chatKey,
      context.req.raw.signal,
    );
    return lockResult(context, logger, result, acquireStatus[result.kind]);
  });
  routes.put("/:chatKey/upload-lock", async (context) => {
    const input = await lockInput(context, logger, ChangeAction);
    if (input instanceof Response) return input;
    const actor = context.get("actor");
    const result = await locks.renew(
      actor.userId,
      actor.sessionId,
      actor.deviceId,
      input.params.chatKey,
      input.body.generation,
      context.req.raw.signal,
    );
    return lockResult(context, logger, result, renewStatus[result.kind]);
  });
  routes.delete("/:chatKey/upload-lock", async (context) => {
    const input = await lockInput(context, logger, ChangeAction);
    if (input instanceof Response) return input;
    const actor = context.get("actor");
    const result = await locks.release(
      actor.userId,
      actor.sessionId,
      actor.deviceId,
      input.params.chatKey,
      input.body.generation,
      context.req.raw.signal,
    );
    return lockResult(context, logger, result, releaseStatus[result.kind]);
  });
  return routes;
}
