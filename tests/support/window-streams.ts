import { APP_VERSION_HEADER } from "@common/contracts/http/app-version";
import { JobStreamRefusal } from "@common/contracts/http/stream";
import { AcquireUploadLockResult } from "@common/contracts/http/upload-locks";
import { EnqueueWindowResult } from "@common/contracts/http/windows";
import { parseResponse } from "@common/contracts/parse-response";
import type { CanonicalChatRef } from "@common/contracts/source";
import type { ControlDb } from "@server/common/control-db/client";
import { createCapability } from "@server/common/jobs/capability";
import type { Clock } from "@server/common/platform/clock";
import { type } from "arktype";
import type { createAuthRequest } from "./auth-harness-process";
import type { createAuthHttpClient } from "./auth-http-client";
import { CAPABILITY_SECRET } from "./machine-manager-fixture";
import { chatKeyOf, type windowDescriptor } from "./worker-device";

type Session = ReturnType<typeof createAuthRequest>;
type Send = ReturnType<typeof createAuthHttpClient>["request"];

/** Registers a chat of the tenant and assigns it to a group the tenant belongs to. */
export async function seedStreamChat(
  control: ControlDb,
  tenantId: string,
  chat: r<CanonicalChatRef>,
  group: r<{ groupId: string; assignedAt: number }>,
) {
  const chatKey = chatKeyOf(chat);
  await control.withWriteRetry(
    () =>
      control.batch([
        control.db
          .insertInto("chats")
          .values({
            id: `${tenantId}-${chatKey}`,
            owner_tenant_id: tenantId,
            chat_key: chatKey,
            network: chat.network,
            account_id: chat.accountId,
            realm_id: chat.realmId ?? null,
            conversation_id: chat.conversationId,
          })
          .onConflict((conflict) => conflict.doNothing()),
        control.db.insertInto("group_assignments").values({
          id: `${group.groupId}-${chatKey}`,
          group_id: group.groupId,
          owner_tenant_id: tenantId,
          mode: "chat",
          chat_key: chatKey,
          created_at: group.assignedAt,
        }),
      ]),
    new AbortController().signal,
  );
  return chatKey;
}

/** Acquires the chat's upload lock for the session's device; returns its generation. */
export async function holdUploadLock(session: Session, chatKey: string) {
  const response = await session(`/v2/chats/${chatKey}/upload-lock`, {});
  const result = parseResponse(AcquireUploadLockResult, await response.json());
  if (result instanceof type.errors || result.kind !== "granted")
    throw new Error(`Upload lock not granted: ${JSON.stringify(result)}`);
  return result.generation;
}

export async function enqueueWindow(
  session: Session,
  window: r<ReturnType<typeof windowDescriptor>>,
) {
  const { chatKey, ...descriptor } = window;
  const response = await session(`/v2/chats/${chatKey}/windows`, descriptor);
  const result = parseResponse(EnqueueWindowResult, await response.json());
  if (result instanceof type.errors) throw new Error("Invalid window answer");
  return {
    status: response.status,
    retryAfter: response.headers.get("retry-after"),
    result,
  };
}

/** The job's stream id, or a failed test when the window was not enqueued. */
export async function enqueuedJob(
  session: Session,
  window: r<ReturnType<typeof windowDescriptor>>,
) {
  const { result } = await enqueueWindow(session, window);
  if (result.kind !== "enqueued" && result.kind !== "existing")
    throw new Error(`Window not enqueued: ${result.kind}`);
  return result.jobId;
}

/**
 * Asks the API to open a job's stream as a device would, but without a
 * WebSocket client, so a refusal's status and body can be read. The request
 * carries no session: only the ticket.
 */
export async function streamAnswer(
  send: Send,
  origin: string,
  jobId: string,
  headers: Readonly<Record<string, string>>,
  search = "",
) {
  const url = new URL(`/v2/jobs/${jobId}/stream${search}`, origin);
  const response = await send(url, {
    method: "GET",
    headers: {
      [APP_VERSION_HEADER]: "1.2.3",
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-version": "13",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      ...headers,
    },
  });
  const text = await response.text();
  const body =
    text.length === 0
      ? null
      : parseResponse(JobStreamRefusal, JSON.parse(text));
  return {
    status: response.status,
    retryAfter: response.headers.get("retry-after"),
    replay: response.headers.get("fly-replay"),
    body,
  };
}

type WorkerHandles = Readonly<{
  control: ControlDb;
  clock: Clock;
  privateUrl: () => string;
  until: (check: () => Promise<boolean>) => Promise<void>;
}>;

/** Waits for the machine manager to give the job a machine; returns its id. */
export async function assignedMachine(api: WorkerHandles, jobId: string) {
  let machineId = "";
  await api.until(async () => {
    const row = await api.control.db
      .selectFrom("worker_machines")
      .select("machine_id")
      .where("job_id", "=", jobId)
      .where("state", "in", ["assigned", "running"])
      .executeTakeFirst();
    machineId = row?.machine_id ?? "";
    return row !== undefined;
  });
  return machineId;
}

/** The job's worker calling the API's private routes with its capability. */
export function workerCall(
  api: WorkerHandles,
  jobId: string,
  machineId: string,
) {
  const capability = createCapability(CAPABILITY_SECRET, api.clock).mint({
    jobId,
    machineId,
    expiresAt: api.clock.now() + 3_600_000,
  });
  return async (path: string, body: unknown) => {
    const response = await fetch(
      `${api.privateUrl()}/internal/v2/jobs/${jobId}/${path}`,
      {
        method: "POST",
        headers: {
          authorization: `Bearer ${capability}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(body),
      },
    );
    return {
      status: response.status,
      body: (await response.json()) as unknown,
    };
  };
}
