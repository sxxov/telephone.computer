import {
  OpenRememberRequestsResult,
  RememberMessageResult,
  RememberRequestResult,
} from "@common/contracts/http/memory-remember";
import { EnqueueWindowResult } from "@common/contracts/http/windows";
import { MAX_OPEN_REMEMBER_REQUESTS } from "@common/contracts/limits";
import { parseResponse } from "@common/contracts/parse-response";
import {
  LIVE_WINDOW_PRIORITY,
  REMEMBER_REQUEST_TTL_MS,
  REMEMBER_WINDOW_PRIORITY,
} from "@server/api/limits";
import type { ControlDb } from "@server/common/control-db/client";
import { type, type Type } from "arktype";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import type { createAuthRequest } from "../../support/auth-harness-process";
import { holdUploadLock } from "../../support/window-streams";
import { fakeMachines, startWorkerApi } from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  registerDevice,
  syntheticEvents,
  windowDescriptor,
} from "../../support/worker-device";

// Remember this over HTTP (P3-18): the request row, its authorization, and the window that carries it.
const CHAT = chatKeyOf(SYNTHETIC_CHAT);

function startApi() {
  return startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: 3_600_000,
    deviceConnectTimeoutMs: 60_000,
  });
}
type Api = Awaited<ReturnType<typeof startApi>>;
type Session = ReturnType<typeof createAuthRequest>;
/** What the helpers use of the harness; the whole harness holds handles that are not readonly. */
type Handles = Readonly<{
  control: ControlDb;
  session: Api["session"];
  tenantId: string;
}>;

async function call<S extends Type>(
  session: Session,
  schema: S,
  path: string,
  body?: r<Record<string, unknown>>,
) {
  const response = await session(path, body);
  const parsed = parseResponse(schema, await response.json()) as unknown;
  if (parsed instanceof type.errors) throw new Error(`Invalid ${path} answer`);
  return {
    status: response.status,
    retryAfter: response.headers.get("retry-after"),
    body: parsed as S["infer"],
  };
}

const remember = (session: Session, messageId: string, chatKey = CHAT) =>
  call(session, RememberMessageResult, "/v2/memories/remember", {
    chatKey,
    sourceMessageId: messageId,
  });

function window(seq: number) {
  const { chatKey: _, ...descriptor } = windowDescriptor(
    syntheticEvents(3, seq),
    seq,
  );
  return descriptor;
}

const enqueue = (session: Session, descriptor: r<Record<string, unknown>>) =>
  call(session, EnqueueWindowResult, `/v2/chats/${CHAT}/windows`, descriptor);

async function requestRow(api: Handles, requestId: string) {
  return api.control.db
    .selectFrom("remember_requests")
    .selectAll()
    .where("id", "=", requestId)
    .executeTakeFirstOrThrow();
}

async function owner(api: Handles) {
  const session = await api.session(0);
  await registerDevice(session, "remember-phone");
  await holdUploadLock(session, CHAT);
  return session;
}

test("a request is the owner's content-free row: asking again returns it, another user cannot see or use it, and a chat that is not theirs is not found", async () => {
  const api = await startApi();
  try {
    const mine = await owner(api);
    const other = await api.session(1);
    const first = await remember(mine, "message-2");
    expect(first).toMatchObject({
      status: 201,
      body: { kind: "requested", status: "pending" },
    });
    if (first.body.kind !== "requested") throw new Error(first.body.kind);
    const { requestId } = first.body;
    expect(await requestRow(api, requestId)).toMatchObject({
      user_id: api.tenantId,
      chat_key: CHAT,
      source_message_id: "message-2",
      status: "pending",
      job_id: null,
      memory_id: null,
    });
    // The same message while its request is open: the same request.
    expect(await remember(mine, "message-2")).toMatchObject({
      status: 200,
      body: { kind: "existing", requestId, status: "pending" },
    });
    // The device reads it: ids only.
    expect(
      await call(mine, OpenRememberRequestsResult, "/v2/memories/remember"),
    ).toEqual({
      status: 200,
      retryAfter: null,
      body: {
        kind: "requests",
        items: [{ requestId, chatKey: CHAT, sourceMessageId: "message-2" }],
      },
    });
    expect(
      await call(
        mine,
        RememberRequestResult,
        `/v2/memories/remember/${requestId}`,
      ),
    ).toMatchObject({
      status: 200,
      body: {
        kind: "request",
        requestId,
        chatKey: CHAT,
        sourceMessageId: "message-2",
        status: "pending",
      },
    });
    // Another user: no such request, an empty list, no chat of theirs, and the window route refuses it.
    expect(
      await call(
        other,
        RememberRequestResult,
        `/v2/memories/remember/${requestId}`,
      ),
    ).toMatchObject({ status: 404, body: { kind: "not_found" } });
    expect(
      (await call(other, OpenRememberRequestsResult, "/v2/memories/remember"))
        .body,
    ).toEqual({ kind: "requests", items: [] });
    expect(await remember(other, "message-2")).toMatchObject({
      status: 404,
      body: { kind: "not_found" },
    });
    expect(await remember(mine, "message-2", "f".repeat(64))).toMatchObject({
      status: 404,
      body: { kind: "not_found" },
    });
    // Requests are strict.
    for (const body of [
      { chatKey: CHAT },
      { chatKey: CHAT, sourceMessageId: "message-2", text: "hello" },
      { chatKey: "not-a-key", sourceMessageId: "message-2" },
    ]) {
      const response = await mine("/v2/memories/remember", body);
      expect(response.status).toBe(400);
      await response.arrayBuffer();
    }
    expect((await requestRow(api, requestId)).status).toBe("pending");
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("a window carries its request ahead of live windows and moves it to processing; another chat's, expired or finished requests are unavailable", async () => {
  const api = await startApi();
  try {
    const mine = await owner(api);
    const made = await remember(mine, "message-2");
    if (made.body.kind !== "requested") throw new Error(made.body.kind);
    const { requestId } = made.body;
    const live = await enqueue(mine, window(10));
    if (live.body.kind !== "enqueued") throw new Error(live.body.kind);
    const carried = await enqueue(mine, {
      ...window(1),
      rememberRequestId: requestId,
    });
    expect(carried).toMatchObject({ status: 201, body: { kind: "enqueued" } });
    if (carried.body.kind !== "enqueued") throw new Error(carried.body.kind);
    const job = await api.control.db
      .selectFrom("jobs")
      .select(["priority", "payload", "group_id"])
      .where("id", "=", carried.body.jobId)
      .executeTakeFirstOrThrow();
    expect(REMEMBER_WINDOW_PRIORITY).toBeLessThan(LIVE_WINDOW_PRIORITY);
    expect(job.priority).toBe(REMEMBER_WINDOW_PRIORITY);
    expect(job.group_id).toBe(api.groupId);
    // The payload holds ids only: the request and the message to remember.
    expect(JSON.parse(job.payload)).toMatchObject({
      rememberRequestId: requestId,
      rememberSourceMessageId: "message-2",
      uploadLockGeneration: 1,
    });
    expect(await requestRow(api, requestId)).toMatchObject({
      status: "processing",
      job_id: carried.body.jobId,
    });
    expect(
      await call(mine, OpenRememberRequestsResult, "/v2/memories/remember"),
    ).toMatchObject({ body: { items: [] } });
    // The same window again is the same job; the message's open request is still the one.
    expect(
      await enqueue(mine, { ...window(1), rememberRequestId: requestId }),
    ).toMatchObject({
      status: 200,
      body: { kind: "existing", jobId: carried.body.jobId },
    });
    expect(await remember(mine, "message-2")).toMatchObject({
      status: 200,
      body: { kind: "existing", requestId, status: "processing" },
    });
    // The same window without the request is a live window of its own.
    const plain = await enqueue(mine, window(1));
    expect(plain.body.kind).toBe("enqueued");
    // Unknown, other users' and finished requests are unavailable.
    for (const unknown of ["no-such-request", "0".repeat(32)])
      expect(
        await enqueue(mine, { ...window(4), rememberRequestId: unknown }),
      ).toMatchObject({ status: 409, body: { kind: "remember_unavailable" } });
    await api.control.run(
      sql`UPDATE remember_requests SET status = 'nothing_to_remember', finished_at = 2
        WHERE id = ${requestId}`,
    );
    expect(
      await enqueue(mine, { ...window(7), rememberRequestId: requestId }),
    ).toMatchObject({ status: 409, body: { kind: "remember_unavailable" } });
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("an open request that expired or whose job failed for good reads as failed, and asking again opens a new one", async () => {
  const api = await startApi();
  try {
    const mine = await owner(api);
    const first = await remember(mine, "message-2");
    if (first.body.kind !== "requested") throw new Error(first.body.kind);
    const carried = await enqueue(mine, {
      ...window(1),
      rememberRequestId: first.body.requestId,
    });
    if (carried.body.kind !== "enqueued") throw new Error(carried.body.kind);
    const read = (requestId: string) =>
      call(mine, RememberRequestResult, `/v2/memories/remember/${requestId}`);
    expect((await read(first.body.requestId)).body).toMatchObject({
      status: "processing",
    });
    // Its job failed for good: no commit can finish it.
    await api.control.run(
      sql`UPDATE jobs SET state = 'failed_final' WHERE id = ${carried.body.jobId}`,
    );
    expect((await read(first.body.requestId)).body).toMatchObject({
      status: "failed",
    });
    const second = await remember(mine, "message-2");
    expect(second).toMatchObject({ status: 201, body: { kind: "requested" } });
    if (second.body.kind !== "requested") throw new Error(second.body.kind);
    expect(second.body.requestId).not.toBe(first.body.requestId);
    expect((await requestRow(api, first.body.requestId)).status).toBe("failed");
    // A request nobody took for a day expires.
    api.clock.advance(REMEMBER_REQUEST_TTL_MS + 1);
    expect((await read(second.body.requestId)).body).toMatchObject({
      status: "failed",
    });
    expect(
      (await call(mine, OpenRememberRequestsResult, "/v2/memories/remember"))
        .body,
    ).toEqual({ kind: "requests", items: [] });
    expect(
      await enqueue(mine, {
        ...window(4),
        rememberRequestId: second.body.requestId,
      }),
    ).toMatchObject({ status: 409, body: { kind: "remember_unavailable" } });
    const third = await remember(mine, "message-2");
    expect(third).toMatchObject({ status: 201, body: { kind: "requested" } });
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("at most MAX_OPEN_REMEMBER_REQUESTS requests wait for the device; taking one frees a place", async () => {
  const api = await startApi();
  try {
    const mine = await owner(api);
    for (let index = 0; index < MAX_OPEN_REMEMBER_REQUESTS; index++)
      expect((await remember(mine, `message-${index + 1}`)).status).toBe(201);
    const refused = await remember(mine, "message-extra");
    expect(refused).toMatchObject({
      status: 429,
      body: { kind: "too_many_open" },
    });
    expect(refused.retryAfter).not.toBeNull();
    // An already open request is still answered, whatever is waiting.
    expect(await remember(mine, "message-1")).toMatchObject({
      status: 200,
      body: { kind: "existing" },
    });
    const listed = await call(
      mine,
      OpenRememberRequestsResult,
      "/v2/memories/remember",
    );
    if (listed.body.kind !== "requests") throw new Error(listed.body.kind);
    expect(listed.body.items).toHaveLength(MAX_OPEN_REMEMBER_REQUESTS);
    // The oldest first.
    expect(listed.body.items[0]!.sourceMessageId).toBe("message-1");
    // A window takes message-1's request off the waiting list, which frees a place.
    const first = listed.body.items[0]!;
    expect(
      await enqueue(mine, { ...window(1), rememberRequestId: first.requestId }),
    ).toMatchObject({ body: { kind: "enqueued" } });
    expect(await remember(mine, "message-extra")).toMatchObject({
      status: 201,
    });
  } finally {
    await api.cleanup();
  }
}, 60_000);
