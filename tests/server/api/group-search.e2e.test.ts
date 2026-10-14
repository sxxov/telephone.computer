import {
  GROUP_SEARCH_POLICY,
  SUGGESTION_CONTEXT_BYTES,
} from "@server/api/limits";
import { createAssignmentQueries } from "@server/common/control-db/queries/assignments";
import { createLogger } from "@server/common/platform/logger";
import { expect, test } from "bun:test";
import { createManualClock } from "../../support/clock";
import {
  searchChatKey,
  seedGroupOwners,
  seedSearchTenants,
  type SearchOwner,
} from "../../support/group-search-fixture";
import {
  assigned,
  capability,
  query,
  workerClient,
} from "../../support/memory-context-api";
import {
  exactRanking,
  isotropicEmbeddings,
} from "../../support/owner-memories";
import { fakeMachines, startWorkerApi } from "../../support/worker-api";
import { syntheticEvents, windowDescriptor } from "../../support/worker-device";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";

const PER_CHAT = 20;
const SLOW_MS = 500;
const signal = new AbortController().signal;
const logger = createLogger({ service: "test", strict: true });

/**
 * A worker API whose tenant opens first run `before`, with five members of
 * its paid group sharing memories: the window job's owner (the job's chat
 * assigned, a second not) and four more members, one assigning by Select All.
 */
async function startGroupApi() {
  let before = async (_tenantId: string) => undefined as void;
  const api = await startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 60_000,
    tenantProvider: (files) => ({
      resolve: async (tenantId, access) => {
        await before(tenantId);
        return files.resolve(tenantId, access);
      },
    }),
  });
  try {
    const actor = api.users[0]!.userId;
    const unassigned = searchChatKey(9, 1);
    // The window job's chat, which the owner shares with the group: the suggestion target's chat.
    const window = windowDescriptor(syntheticEvents(3, 1));
    const others: SearchOwner[] = [1, 2, 3, 4].map((index) => ({
      tenantId: `search-member-${index}`,
      assigned: [searchChatKey(index, 0)],
      unassigned: index === 4 ? [] : [searchChatKey(index, 1)],
      selectAll: index === 4,
    }));
    // The owner's job chat is already assigned to the group; its second is registered only.
    await seedGroupOwners(
      api.control,
      api.groupId,
      [{ tenantId: actor, assigned: [], unassigned: [unassigned] }, ...others],
      1000,
    );
    const embed = isotropicEmbeddings(EMBEDDING_DIMS, 11);
    const memories = await seedSearchTenants(
      api.tenantsRoot,
      [
        {
          tenantId: actor,
          assigned: [window.chatKey],
          unassigned: [unassigned],
        },
        ...others,
      ],
      PER_CHAT,
      () => embed(0),
    );
    const eligible = new Set([
      window.chatKey,
      ...others.flatMap((owner) => owner.assigned),
    ]);
    const enqueued = await api.jobs.enqueue(
      {
        kind: "window",
        idempotencyKey: "group-search-window",
        priority: 0,
        groupId: api.groupId,
        payload: { tenantId: actor, ...window, uploadLockGeneration: 1 },
      },
      signal,
    );
    if (enqueued.kind !== "enqueued") throw new Error("Job not enqueued");
    const job = await assigned(api, enqueued.jobId);
    const token = capability(api, job);
    const worker = workerClient(api, job.jobId, token);
    expect((await worker.claim(signal)).kind).toBe("claimed");
    return {
      api,
      job,
      token,
      worker,
      memories,
      eligible,
      target: window.chatKey,
      setBefore: (next: (tenantId: string) => Promise<void>) => {
        before = next;
      },
    };
  } catch (error) {
    await api.cleanup();
    throw error;
  }
}

async function post(
  privateUrl: string,
  jobId: string,
  token: string,
  body: unknown,
) {
  const response = await fetch(
    `${privateUrl}/internal/v2/jobs/${jobId}/group-search`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  return { status: response.status, body: (await response.json()) as unknown };
}

test("group search over five members: a slow member times out and the other four answer, under the job's lease", async () => {
  const group = await startGroupApi();
  const { api, worker } = group;
  try {
    group.setBefore(async (tenantId) => {
      if (tenantId === "search-member-3") await Bun.sleep(SLOW_MS);
    });
    const vector = isotropicEmbeddings(EMBEDDING_DIMS, 5)(0);
    const started = performance.now();
    const found = await worker.groupSearch(1, query(vector), signal);
    const durationMs = Math.round(performance.now() - started);
    logger.info("memory.group_search_latency", { count: 5, durationMs });
    expect(found).toMatchObject({
      kind: "found",
      accessEpoch: 0,
      coverage: { owners: 5, ownersSearched: 4, timedOut: 1, truncated: false },
    });
    if (found.kind !== "found") throw new Error("Expected memories");
    const answering = group.memories.filter(
      (memory) =>
        group.eligible.has(memory.chatKey) &&
        memory.ownerTenantId !== "search-member-3",
    );
    // The group's top k, and every memory of the job's own chat (its top k: it holds k).
    const { target } = group;
    const union = new Set([
      ...exactRanking(answering, vector, GROUP_SEARCH_POLICY.k),
      ...answering
        .filter((memory) => memory.chatKey === target)
        .map((memory) => memory.id),
    ]);
    const ranked = exactRanking(
      answering.filter((memory) => union.has(memory.id)),
      vector,
      union.size,
    );
    const ids = found.memories.map((memory) => memory.id);
    expect(ids).toEqual(ranked.slice(0, ids.length));
    expect(ids.length + found.omitted).toBe(ranked.length);
    expect(found.omitted).toBeGreaterThan(0);
    const bytes = found.memories.reduce(
      (sum, memory) =>
        sum + Buffer.byteLength(JSON.stringify(memory.memory)) + 1,
      0,
    );
    expect(bytes).toBeLessThanOrEqual(SUGGESTION_CONTEXT_BYTES);
    logger.info("memory.suggestion_context", { count: ids.length, bytes });
    for (const memory of found.memories) {
      const seeded = answering.find((each) => each.id === memory.id)!;
      expect([memory.ownerTenantId, memory.chatKey]).toEqual([
        seeded.ownerTenantId,
        seeded.chatKey,
      ]);
      const speaker =
        memory.chatKey === target
          ? "a participant in this chat"
          : "a participant in another chat";
      expect(memory.memory).toBe(
        `<memory speaker="${speaker}" time="2026-10-01T00:00:00.000Z">Synthetic memory ${memory.id} about the weekly cafe meeting.</memory>`,
      );
    }
    // A query equal to the owner's unassigned memory still finds only shared memories.
    const hidden = group.memories.find(
      (memory) => !group.eligible.has(memory.chatKey),
    )!;
    const near = await worker.groupSearch(1, query(hidden.vector), signal);
    if (near.kind !== "found") throw new Error("Expected memories");
    expect(near.memories.map((memory) => memory.id)).not.toContain(hidden.id);
    const body = { leaseGeneration: 1, vector: query(vector) };
    expect(
      await post(api.privateUrl(), group.job.jobId, group.token, {
        ...body,
        text: "what did we agree",
      }),
    ).toEqual({ status: 400, body: { kind: "invalid_request" } });
    expect(await worker.groupSearch(2, query(vector), signal)).toEqual({
      kind: "lost",
    });
  } finally {
    await api.cleanup();
  }
}, 60_000);

test("an assignment removed while the group search runs answers access_changed; the retry has a new epoch", async () => {
  const group = await startGroupApi();
  const { api, worker } = group;
  try {
    const assignments = createAssignmentQueries(
      api.control,
      createManualClock(2000),
    );
    const removed = searchChatKey(3, 0);
    let unassigned = false;
    group.setBefore(async (tenantId) => {
      if (tenantId !== "search-member-2" || unassigned) return;
      unassigned = true;
      await assignments.unassignChat(
        "search-member-3",
        api.groupId,
        removed,
        signal,
      );
    });
    const vector = isotropicEmbeddings(EMBEDDING_DIMS, 6)(0);
    expect(await worker.groupSearch(1, query(vector), signal)).toEqual({
      kind: "access_changed",
    });
    const retried = await worker.groupSearch(1, query(vector), signal);
    expect(retried).toMatchObject({
      kind: "found",
      accessEpoch: 1,
      coverage: { owners: 4, ownersSearched: 4, timedOut: 0 },
    });
    if (retried.kind !== "found") throw new Error("Expected memories");
    expect(retried.memories.some((memory) => memory.chatKey === removed)).toBe(
      false,
    );
    // A suggest job searches as its actor, the member whose device asked (P3-06); a job whose
    // actor is no member of the group may not search it.
    for (const [index, tenantId] of [api.tenantId, "no-member"].entries()) {
      const suggest = await api.jobs.enqueue(
        {
          kind: "suggest",
          idempotencyKey: `group-search-suggest-${index}`,
          priority: 0,
          payload: {
            tenantId,
            chatKey: group.target,
            groupId: api.groupId,
            targetKey: "e".repeat(64),
            sourceMessageId: "message-1",
            accessEpoch: 1,
            requestingDeviceId: "device-1",
          },
        },
        signal,
      );
      if (suggest.kind !== "enqueued") throw new Error("Job not enqueued");
      const job = await assigned(api, suggest.jobId);
      const suggestWorker = workerClient(api, job.jobId, capability(api, job));
      expect((await suggestWorker.claim(signal)).kind).toBe("claimed");
      expect(
        (await suggestWorker.groupSearch(1, query(vector), signal)).kind,
      ).toBe(index === 0 ? "found" : "not_authorized");
    }
  } finally {
    await api.cleanup();
  }
}, 60_000);
