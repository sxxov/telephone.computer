import type { StartHistoryRun } from "@common/contracts/http/history";
import { MAX_HISTORY_JOB_WINDOWS } from "@common/contracts/limits";
import { planHistoryJobs } from "@server/api/routes/history-plan";
import type { ControlDb } from "@server/common/control-db/client";
import { createHistoryRunQueries } from "@server/common/control-db/queries/history-runs";
import type { createJobLifecycle } from "@server/common/jobs/lifecycle";
import { digest } from "@server/common/platform/digest";
import { uuidv7 } from "@server/common/platform/ids";

type HistoryWindow = StartHistoryRun["windows"][number];

type Jobs = Pick<ReturnType<typeof createJobLifecycle>, "prepare">;

/** Content-free history windows of `size` messages each, from sequence `fromSeq`. */
export function historyWindows(
  chatKey: string,
  count: number,
  size: number,
  fromSeq = 1,
): HistoryWindow[] {
  return Array.from({ length: count }, (_, index) => {
    const start = fromSeq + index * size;
    return {
      fromSeq: start,
      throughSeq: start + size - 1,
      messageCount: size,
      digest: digest("history_window", [chatKey, start, size]),
    };
  });
}

/**
 * Lets `deviceId` start runs for the tenant's chat: the chat assigned to an
 * active, entitled group the tenant belongs to, and the chat's upload lock.
 */
export async function fundHistoryChat(
  control: ControlDb,
  scope: r<{
    tenantId: string;
    chatKey: string;
    deviceId: string;
    groupId: string;
    lockGeneration: number;
  }>,
) {
  const { tenantId, chatKey, groupId } = scope;
  await control.batch([
    control.db
      .insertInto("groups")
      .values({
        id: groupId,
        status: "active",
        name: "History group",
        owner_tenant_id: tenantId,
        created_at: 1,
      })
      .onConflict((conflict) => conflict.doNothing()),
    control.db
      .insertInto("pilot_grants")
      .values({
        id: `grant-${groupId}`,
        tenant_id: tenantId,
        issued_at: 1,
        consumed_group_id: groupId,
      })
      .onConflict((conflict) => conflict.doNothing()),
    control.db
      .insertInto("entitlements")
      .values({
        group_id: groupId,
        grant_id: `grant-${groupId}`,
        active: 1,
        activated_at: 1,
      })
      .onConflict((conflict) => conflict.doNothing()),
    control.db
      .insertInto("group_members")
      .values({ group_id: groupId, tenant_id: tenantId, joined_at: 1 })
      .onConflict((conflict) => conflict.doNothing()),
    control.db
      .insertInto("group_assignments")
      .values({
        id: `${groupId}-${chatKey}`,
        group_id: groupId,
        owner_tenant_id: tenantId,
        mode: "chat",
        chat_key: chatKey,
        created_at: 1,
      })
      .onConflict((conflict) => conflict.doNothing()),
    control.db
      .insertInto("upload_locks")
      .values({
        tenant_id: tenantId,
        chat_key: chatKey,
        device_id: scope.deviceId,
        generation: scope.lockGeneration,
        expires_at: Number.MAX_SAFE_INTEGER,
      })
      .onConflict((conflict) =>
        conflict.columns(["tenant_id", "chat_key"]).doUpdateSet({
          device_id: scope.deviceId,
          generation: scope.lockGeneration,
        }),
      ),
  ]);
}

/**
 * Starts a run through the queries as `POST /v2/chats/{chatKey}/history-runs`
 * does: the windows split into jobs, each prepared by the job library.
 */
export function startHistoryRun(
  control: ControlDb,
  jobs: Jobs,
  input: r<{
    tenantId: string;
    chatKey: string;
    deviceId: string;
    windows: readonly HistoryWindow[];
    now: number;
    maxMessages?: number;
    discovered?: number;
    fetched?: number;
    /** Queue room left to live work; none unless a test asks. */
    liveQueueReserve?: number;
  }>,
) {
  const runId = uuidv7();
  const prepared = planHistoryJobs(input.windows, {
    maxWindows: MAX_HISTORY_JOB_WINDOWS,
    maxMessages: input.maxMessages ?? 4_000,
  }).map((range) =>
    jobs.prepare({
      kind: "history",
      idempotencyKey: `history:${runId}:${range.fromWindow}`,
      priority: 0,
      payload: {
        tenantId: input.tenantId,
        chatKey: input.chatKey,
        historyRunId: runId,
        ...range,
        uploadLockGeneration: 0,
      },
    }),
  );
  const messages = input.windows.reduce(
    (sum, window) => sum + window.messageCount,
    0,
  );
  return createHistoryRunQueries(control).start(
    {
      runId,
      tenantId: input.tenantId,
      chatKey: input.chatKey,
      deviceId: input.deviceId,
      planDigest: digest("history_plan.v1", input.windows),
      discovered: input.discovered ?? messages,
      fetched: input.fetched ?? messages,
      windows: input.windows,
      jobs: prepared.map((item) => item.job),
      maxQueuedJobs: prepared[0]!.maxQueuedJobs,
      liveQueueReserve: input.liveQueueReserve ?? 0,
      now: input.now,
    },
    new AbortController().signal,
  );
}
