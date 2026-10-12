import type { CanonicalChatRef } from "@common/contracts/source";
import type { ControlDb } from "@server/common/control-db/client";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import {
  enqueuedJob,
  enqueueWindow,
  holdUploadLock,
  seedStreamChat,
} from "../../support/window-streams";
import {
  fakeMachines,
  startWorkerApi,
  type WorkerApi,
} from "../../support/worker-api";
import {
  SYNTHETIC_CHAT,
  chatKeyOf,
  registerDevice,
  requestTicket,
  syntheticEvents,
  windowDescriptor,
} from "../../support/worker-device";

/** What the helpers use of the harness; the whole harness holds handles that are not readonly. */
type Handles = Readonly<{
  control: ControlDb;
  session: WorkerApi["session"];
  tenantId: string;
}>;

// Leases and machine starts never lapse unless a test moves the clock this far.
const LEASE_MS = 3_600_000;
const UPLOAD_LOCK_TTL_MS = 30_000;

function startApi(maxQueuedJobs?: number) {
  return startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: LEASE_MS,
    deviceConnectTimeoutMs: 60_000,
    ...(maxQueuedJobs === undefined ? {} : { maxQueuedJobs }),
  });
}

function window(seq: number, chat: r<CanonicalChatRef> = SYNTHETIC_CHAT) {
  return windowDescriptor(syntheticEvents(3, seq, chat), seq, chat);
}

async function phone(api: Handles, name: string) {
  const session = await api.session();
  const deviceId = await registerDevice(session, name);
  return { session, deviceId };
}

async function job(api: Handles, jobId: string) {
  const row = await api.control.db
    .selectFrom("jobs")
    .select([
      "kind",
      "tenant_id",
      "chat_key",
      "group_id",
      "priority",
      "payload",
    ])
    .where("id", "=", jobId)
    .executeTakeFirstOrThrow();
  return { ...row, payload: JSON.parse(row.payload) as unknown };
}

/** An active, entitled group of the tenant with one assignment made at `assignedAt`. */
async function seedGroup(
  control: ControlDb,
  tenantId: string,
  group: r<{
    id: string;
    assignedAt: number;
    chatKey: string | null;
    status?: "active" | "paused";
  }>,
) {
  await control.withWriteRetry(
    () =>
      control.batch([
        sql`INSERT INTO groups (id, owner_tenant_id, status, name, created_at)
          VALUES (${group.id}, ${tenantId}, ${group.status ?? "active"}, 'Synthetic funding group', 1)`,
        sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at)
          VALUES (${group.id}, ${tenantId}, 'owner', 1)`,
        sql`INSERT INTO pilot_grants (id, tenant_id, issued_at, consumed_group_id)
          VALUES (${`grant-${group.id}`}, ${tenantId}, 1, ${group.id})`,
        sql`INSERT INTO entitlements (group_id, grant_id, active, activated_at)
          VALUES (${group.id}, ${`grant-${group.id}`}, 1, 1)`,
        sql`INSERT INTO group_assignments (id, group_id, owner_tenant_id, mode, chat_key, created_at)
          VALUES (${`assignment-${group.id}`}, ${group.id}, ${tenantId},
            ${group.chatKey === null ? "select_all" : "chat"}, ${group.chatKey}, ${group.assignedAt})`,
      ]),
    new AbortController().signal,
  );
}

async function setGroupStatus(
  control: ControlDb,
  groupId: string,
  status: string,
) {
  await control.withWriteRetry(
    () =>
      control.run(
        sql`UPDATE groups SET status = ${status} WHERE id = ${groupId}`,
      ),
    new AbortController().signal,
  );
}

test("only the device holding the chat's upload lock enqueues a window, once per window", async () => {
  const api = await startApi();
  try {
    const unregistered = await api.session();
    expect(await enqueueWindow(unregistered, window(1))).toMatchObject({
      status: 409,
      result: { kind: "device_registration_required" },
    });
    const holder = await phone(api, "windows-holder");
    const other = await phone(api, "windows-other");
    expect(await enqueueWindow(holder.session, window(1))).toMatchObject({
      status: 409,
      result: { kind: "upload_lock_required" },
    });
    const chatKey = chatKeyOf(SYNTHETIC_CHAT);
    expect(await holdUploadLock(holder.session, chatKey)).toBe(1);
    const first = await enqueueWindow(holder.session, window(1));
    expect(first).toMatchObject({ status: 201, result: { kind: "enqueued" } });
    if (first.result.kind !== "enqueued") throw new Error("Expected a job");
    const { jobId } = first.result;
    const { chatKey: _, ...descriptor } = window(1);
    expect(await job(api, jobId)).toEqual({
      kind: "window",
      tenant_id: api.tenantId,
      chat_key: chatKey,
      group_id: api.groupId,
      // Live windows sort first in assignment order.
      priority: 0,
      payload: {
        tenantId: api.tenantId,
        chatKey,
        ...descriptor,
        uploadLockGeneration: 1,
      },
    });
    // The same window again is the same job; another device of the tenant may not enqueue.
    expect(await enqueueWindow(holder.session, window(1))).toEqual({
      status: 200,
      retryAfter: null,
      result: { kind: "existing", jobId },
    });
    expect(await enqueueWindow(other.session, window(1))).toMatchObject({
      status: 409,
      result: { kind: "upload_lock_required" },
    });
    const next = await enqueuedJob(holder.session, window(4));
    expect(next).not.toBe(jobId);
    expect(
      await api.control.db
        .selectFrom("jobs")
        .select(({ fn }) => fn.countAll<number>().as("count"))
        .where("kind", "=", "window")
        .executeTakeFirstOrThrow(),
    ).toEqual({ count: 2 });
    for (const body of [
      { ...descriptor, fromSeq: 4 },
      { ...descriptor, messageCount: 4 },
      { ...descriptor, text: "content" },
      { ...descriptor, digest: "not-a-digest" },
    ]) {
      const response = await holder.session(
        `/v2/chats/${chatKey}/windows`,
        body,
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ kind: "invalid_request" });
    }
    const badChat = await holder.session(
      "/v2/chats/not-a-key/windows",
      descriptor,
    );
    expect(badChat.status).toBe(400);
    await badChat.arrayBuffer();
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("a window enqueued again under a newer lock generation moves to the new holder", async () => {
  const api = await startApi();
  try {
    const holder = await phone(api, "windows-rebind");
    const chatKey = chatKeyOf(SYNTHETIC_CHAT);
    expect(await holdUploadLock(holder.session, chatKey)).toBe(1);
    const jobId = await enqueuedJob(holder.session, window(1));
    api.clock.advance(UPLOAD_LOCK_TTL_MS);
    expect(await enqueueWindow(holder.session, window(1))).toMatchObject({
      status: 409,
      result: { kind: "upload_lock_required" },
    });
    expect(await holdUploadLock(holder.session, chatKey)).toBe(2);
    expect(await enqueueWindow(holder.session, window(1))).toMatchObject({
      status: 200,
      result: { kind: "existing", jobId },
    });
    expect(await job(api, jobId)).toMatchObject({
      group_id: api.groupId,
      payload: { uploadLockGeneration: 2 },
    });
    // The holder at generation 2 can stream it; the job keeps its funding group.
    expect((await requestTicket(holder.session, jobId)).result.kind).not.toBe(
      "upload_lock_required",
    );
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("a chat in no paid group is not_entitled, and the oldest assignment's active entitled group funds the window", async () => {
  const api = await startApi();
  try {
    const holder = await phone(api, "windows-funding");
    const unassigned = { ...SYNTHETIC_CHAT, conversationId: "unassigned" };
    await api.control.withWriteRetry(
      () =>
        api.control.run(
          api.control.db.insertInto("chats").values({
            id: "unassigned-chat",
            owner_tenant_id: api.tenantId,
            chat_key: chatKeyOf(unassigned),
            network: unassigned.network,
            account_id: unassigned.accountId,
            realm_id: null,
            conversation_id: unassigned.conversationId,
          }),
        ),
      new AbortController().signal,
    );
    expect(await enqueueWindow(holder.session, window(1, unassigned))).toEqual({
      status: 403,
      retryAfter: null,
      result: { kind: "not_entitled" },
    });
    // The chat is in the seeded group (assigned at 2,000) and in an older assignment (1,500).
    const shared = { ...SYNTHETIC_CHAT, conversationId: "funded" };
    const chatKey = await seedStreamChat(api.control, api.tenantId, shared, {
      groupId: api.groupId,
      assignedAt: 2000,
    });
    await seedGroup(api.control, api.tenantId, {
      id: "older-group",
      assignedAt: 1500,
      chatKey,
    });
    await holdUploadLock(holder.session, chatKey);
    const funded = async (seq: number) =>
      (await job(api, await enqueuedJob(holder.session, window(seq, shared))))
        .group_id;
    expect(await funded(1)).toBe("older-group");
    await setGroupStatus(api.control, "older-group", "paused");
    expect(await funded(4)).toBe(api.groupId);
    // Select All counts as an assignment of every chat, from when it was made.
    await seedGroup(api.control, api.tenantId, {
      id: "select-all-group",
      assignedAt: 1000,
      chatKey: null,
    });
    expect(await funded(7)).toBe("select-all-group");
    // With every funding group gone, the lock alone does not admit a window.
    await setGroupStatus(api.control, "select-all-group", "paused");
    await setGroupStatus(api.control, api.groupId, "paused");
    expect(
      await enqueueWindow(holder.session, window(10, shared)),
    ).toMatchObject({ status: 403, result: { kind: "not_entitled" } });
  } finally {
    await api.cleanup();
  }
}, 30_000);

test("past the queued-job limit a window answers capacity_exhausted with Retry-After", async () => {
  const api = await startApi(2);
  try {
    const holder = await phone(api, "windows-capacity");
    await holdUploadLock(holder.session, chatKeyOf(SYNTHETIC_CHAT));
    await enqueuedJob(holder.session, window(1));
    await enqueuedJob(holder.session, window(4));
    expect(await enqueueWindow(holder.session, window(7))).toEqual({
      status: 503,
      retryAfter: "1",
      result: { kind: "capacity_exhausted" },
    });
  } finally {
    await api.cleanup();
  }
}, 30_000);
