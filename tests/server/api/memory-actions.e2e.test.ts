import { ChangesResult } from "@common/contracts/http/changes";
import {
  GroupMemoriesResult,
  InvalidMemoriesRequest,
  OwnerMemoriesResult,
  SharedAssignmentsResult,
} from "@common/contracts/http/memories";
import {
  ClearChatMemoriesResult,
  ClearMemoriesStatusResult,
  DeleteMemoryResult,
  MemoriesBySourcesResult,
} from "@common/contracts/http/memory-actions";
import { parseResponse } from "@common/contracts/parse-response";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { type, type Type } from "arktype";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "kysely";
import {
  cacheOptions,
  cachedTargets,
} from "../../support/memory-actions-cache";
import {
  chatHistory,
  historyCitation,
  seedHistory,
} from "../../support/memory-history";
import { openFileTenants } from "../../support/owner-memories";
import { fakeMachines, startWorkerApi } from "../../support/worker-api";
import { chatKeyOf, SYNTHETIC_CHAT } from "../../support/worker-device";

// The memory actions of the final UI over HTTP (P3-17). User 0 owns a chat of 1,200 memories (one
// superseded, one invalidated by a deleted source) in a workspace with user 1, who shows the same
// WhatsApp conversation from their own chat and has a memory of their own about one of its messages;
// user 2 is in no workspace with either.
const COUNT = 1200;
const SECOND_CHAT = chatKeyOf(SYNTHETIC_CHAT);
const MEMBER_CHAT = "7".padStart(64, "0");
const UNREGISTERED = "e".repeat(64);
const MEMBER_MEMORY = "member-memory-000000";

let api: Awaited<ReturnType<typeof startWorkerApi>>;
let sessions: Awaited<ReturnType<typeof api.session>>[];
let history: ReturnType<typeof chatHistory>;
let second: ReturnType<typeof chatHistory>;
let owner: string;
let workspace: string;

beforeAll(async () => {
  api = await startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 60_000,
  });
  owner = api.users[0]!.userId;
  workspace = api.groupId;
  await api.control.run(
    sql`UPDATE "user" SET name = 'Aisha Rahman' WHERE id = ${owner}`,
  );
  history = chatHistory("history", api.chatKeys[0]!, COUNT);
  second = chatHistory("second", SECOND_CHAT, 30);
  const tenants = await openFileTenants(api.tenantsRoot, EMBEDDING_DIMS);
  try {
    await tenants.write(owner, (_db, client) =>
      seedHistory(client, {
        memories: [...history, ...second],
        supersessions: [
          { oldMemoryId: history[10]!.id, newMemoryId: history[150]!.id },
        ],
        invalidations: [
          { memoryId: history[20]!.id, reason: "source_deleted" },
        ],
      }),
    );
    // User 1's own memory cites the same WhatsApp message as the owner's memory 3, in their own chat.
    const own = {
      ...chatHistory("member", MEMBER_CHAT, 1)[0]!,
      id: MEMBER_MEMORY,
    };
    await tenants.write(api.users[1]!.userId, async (_db, client) => {
      const { insertCitations, insertMemories } =
        await import("@server/common/tenant-db/queries/memories");
      const { insertSourceMessages, sourceRefId } =
        await import("@server/common/tenant-db/queries/sources");
      const { runTenantBatch } =
        await import("@server/common/tenant-db/queries/statements");
      const cited = historyCitation(history[3]!);
      await runTenantBatch(client, [
        ...insertSourceMessages(MEMBER_CHAT, [
          {
            ...cited,
            senderRef: "a".repeat(64),
            contentDigest: "d".repeat(64),
          },
        ]),
        ...insertMemories([own]),
        ...insertCitations([
          {
            memoryId: own.id,
            sourceRefId: sourceRefId(
              MEMBER_CHAT,
              cited.sourceMessageId,
              cited.revision,
            ),
          },
        ]),
      ]);
    });
  } finally {
    await tenants.close();
  }
  // User 1 registers their chat of the same conversation (the owner's chat key is its canonical id).
  await api.control.run(
    api.control.db.insertInto("chats").values({
      id: `${api.users[1]!.userId}-member-chat`,
      owner_tenant_id: api.users[1]!.userId,
      chat_key: MEMBER_CHAT,
      network: "whatsapp",
      account_id: "member-account",
      realm_id: null,
      conversation_id: "member-conversation",
      canonical_chat_id: api.chatKeys[0]!,
    }),
  );
  sessions = await Promise.all([0, 1, 2].map((index) => api.session(index)));
}, 120_000);

afterAll(async () => {
  await api.cleanup();
});

type Caller = (typeof sessions)[number];

/** One call as `user`, its answer read as a client reads it. */
async function call<S extends Type>(
  user: number,
  schema: S,
  path: string,
  body?: r<Record<string, unknown>>,
  method?: Parameters<Caller>[2],
) {
  const response = await sessions[user]!(path, body, method);
  const parsed = parseResponse(schema, await response.json()) as unknown;
  if (parsed instanceof type.errors) throw new Error("Invalid answer");
  return { status: response.status, body: parsed as S["infer"] };
}

const sources = (user: number, chatKey: string, ids: readonly string[]) =>
  call(user, MemoriesBySourcesResult, "/v2/memories/by-sources", {
    chatKey,
    sourceMessageIds: ids,
  });
const remove = (user: number, memoryId: string) =>
  call(
    user,
    DeleteMemoryResult,
    `/v2/memories/${memoryId}`,
    undefined,
    "DELETE",
  );
const clear = (user: number, chatKey: string) =>
  call(user, ClearChatMemoriesResult, "/v2/memories/clear", { chatKey });
const progress = (user: number, jobId: string) =>
  call(user, ClearMemoriesStatusResult, `/v2/memories/clear/${jobId}`);
/** What `user`'s change feed says about finished clears: the entries of the two memory kinds, oldest first. */
async function clearEntries(user: number) {
  const page = await call(user, ChangesResult, "/v2/changes?after=0&limit=500");
  if (page.body.kind !== "changes") throw new Error(page.body.kind);
  return page.body.items.filter((item) => item.kind.endsWith("_memories"));
}
const message = (row: r<(typeof history)[number]>) =>
  historyCitation(row).sourceMessageId;

/** The owner's memories of their chat, by id, as the owner browses them. */
async function ownerBrowse(chatKey: string) {
  const items = [];
  let cursor = "";
  for (;;) {
    const page = await call(
      0,
      OwnerMemoriesResult,
      `/v2/memories?chatKey=${chatKey}&limit=100${cursor}`,
    );
    if (page.body.kind !== "memories") throw new Error(page.body.kind);
    items.push(...page.body.items);
    if (page.body.next === null) return new Map(items.map((m) => [m.id, m]));
    cursor = `&cursor=${encodeURIComponent(page.body.next)}`;
  }
}

/** The memories a by-sources answer lists, as `[id, owner kind, Space name]`, in id order. */
function listed(
  item: r<{
    memories: {
      id: string;
      owner: { kind: string };
      space: { name: string } | null;
    }[];
  }>,
) {
  return item.memories
    .map((memory) => [memory.id, memory.owner.kind, memory.space?.name ?? null])
    .sort();
}

test("by-sources: the owner sees their own active memories, a workspace member also the owner's through the shared conversation, an outsider nothing", async () => {
  const ids = [3, 4, 10, 20, 150].map((index) => message(history[index]!));
  ids.push("never-cited");
  const mine = await sources(0, api.chatKeys[0]!, ids);
  expect(mine.status).toBe(200);
  if (mine.body.kind !== "sources") throw new Error(mine.body.kind);
  expect(mine.body.items.map((item) => item.count)).toEqual([1, 1, 0, 0, 1, 0]);
  expect(mine.body.items.map((item) => item.sourceMessageId)).toEqual(ids);
  expect(mine.body.coverage).toEqual({
    sharedMembers: 0,
    sharedMembersRead: 0,
    truncated: false,
  });
  const space = await api.control.db
    .selectFrom("groups")
    .select("name")
    .where("id", "=", workspace)
    .executeTakeFirstOrThrow();
  // Superseded, and invalidated by a deleted source: not valid memories. Each valid one carries its
  // text, its owner and the Space that shares the chat.
  expect(mine.body.items[0]!.memories).toEqual([
    {
      id: history[3]!.id,
      text: history[3]!.content,
      owner: { kind: "own" },
      space: { id: workspace, name: space.name },
    },
  ]);
  expect(listed(mine.body.items[4]!)).toEqual([
    [history[150]!.id, "own", space.name],
  ]);
  // The member's own memory of message 3 and the owner's, shared through the workspace.
  const shared = await sources(1, MEMBER_CHAT, ids);
  expect(shared.status).toBe(200);
  if (shared.body.kind !== "sources") throw new Error(shared.body.kind);
  expect(shared.body.coverage).toEqual({
    sharedMembers: 1,
    sharedMembersRead: 1,
    truncated: false,
  });
  expect(shared.body.items.map((item) => item.count)).toEqual([
    2, 1, 0, 0, 1, 0,
  ]);
  expect(listed(shared.body.items[0]!)).toEqual(
    [
      [history[3]!.id, "member", space.name],
      // The member did not assign their own chat to the workspace, so nothing shares it.
      [MEMBER_MEMORY, "own", null],
    ].sort(),
  );
  const theirs = shared.body.items[0]!.memories.find(
    (memory) => memory.id === history[3]!.id,
  )!;
  // The owner is named by the name they go by (M13), and their text is readable.
  expect(theirs).toEqual({
    id: history[3]!.id,
    text: history[3]!.content,
    owner: { kind: "member", tenantId: owner, name: "Aisha Rahman" },
    space: { id: workspace, name: space.name },
  });
  // No message text, refs or revisions leave a tenant.
  expect(JSON.stringify(shared.body)).not.toContain("speaker-");
  expect(JSON.stringify(shared.body)).not.toContain("original");
  // An outsider in no workspace with the owner has the same chat key registered and sees nothing,
  // and neither does anyone asking after a chat they never registered.
  for (const [user, chatKey] of [
    [2, api.chatKeys[0]!],
    [2, UNREGISTERED],
    [1, api.chatKeys[0]!],
    [1, UNREGISTERED],
  ] as const) {
    const answer = await sources(user, chatKey, ids);
    expect(answer.status).toBe(200);
    if (answer.body.kind !== "sources") throw new Error(answer.body.kind);
    expect(answer.body.items.map((item) => item.count)).toEqual([
      0, 0, 0, 0, 0, 0,
    ]);
    expect(answer.body.items.every((item) => item.memories.length === 0)).toBe(
      true,
    );
    expect(answer.body.coverage.sharedMembersRead).toBe(0);
  }
});

test("by-sources: access that ends ends the answer: an unassigned chat, a paused workspace and a member who left share nothing", async () => {
  const ids = [3, 4].map((index) => message(history[index]!));
  const shared = () => sources(1, MEMBER_CHAT, ids);
  const counts = async () => {
    const answer = await shared();
    if (answer.body.kind !== "sources") throw new Error(answer.body.kind);
    return answer.body.items.map((item) => item.count);
  };
  expect(await counts()).toEqual([2, 1]);
  const assignment = await api.control.db
    .selectFrom("group_assignments")
    .selectAll()
    .where("group_id", "=", workspace)
    .where("owner_tenant_id", "=", owner)
    .where("chat_key", "=", api.chatKeys[0]!)
    .executeTakeFirstOrThrow();
  await api.control.run(
    api.control.db
      .deleteFrom("group_assignments")
      .where("id", "=", assignment.id),
  );
  expect(await counts()).toEqual([1, 0]);
  await api.control.run(
    api.control.db.insertInto("group_assignments").values(assignment),
  );
  expect(await counts()).toEqual([2, 1]);
  await api.control.run(
    sql`UPDATE groups SET status = 'paused' WHERE id = ${workspace}`,
  );
  expect(await counts()).toEqual([1, 0]);
  await api.control.run(
    sql`UPDATE groups SET status = 'active' WHERE id = ${workspace}`,
  );
  await api.control.run(
    sql`DELETE FROM group_members WHERE group_id = ${workspace} AND tenant_id = ${owner}`,
  );
  expect(await counts()).toEqual([1, 0]);
  await api.control.run(
    sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at) VALUES (${workspace}, ${owner}, 'owner', 1000)`,
  );
  expect(await counts()).toEqual([2, 1]);
});

test("by-sources refuses a request that is not strictly valid", async () => {
  const valid = {
    chatKey: api.chatKeys[0]!,
    sourceMessageIds: ["message-1"],
  };
  const hundredOne = Array.from({ length: 101 }, (_, index) => `m-${index}`);
  for (const body of [
    { ...valid, sourceMessageIds: [] },
    { ...valid, sourceMessageIds: hundredOne },
    { ...valid, sourceMessageIds: ["a", "a"] },
    { ...valid, extra: true },
    { ...valid, chatKey: "short" },
    { sourceMessageIds: ["a"] },
  ]) {
    const answer = await call(
      0,
      InvalidMemoriesRequest,
      "/v2/memories/by-sources",
      body,
    );
    expect(answer).toEqual({ status: 400, body: { kind: "invalid_request" } });
  }
  const full = Array.from({ length: 100 }, (_, index) => `m-${index}`);
  expect((await sources(0, api.chatKeys[0]!, full)).body).toMatchObject({
    kind: "sources",
  });
  const withQuery = await call(
    0,
    InvalidMemoriesRequest,
    "/v2/memories/by-sources?chatKey=x",
    valid,
  );
  expect(withQuery.status).toBe(400);
});

test("delete: only the owner invalidates a memory as user_deleted, the suggestions citing it go, others see it invalidated, and a repeat changes nothing", async () => {
  const target = history[30]!;
  const bystander = history[31]!;
  // The workspace caches options for two targets: one cites the memory, one only its neighbour.
  await cacheOptions(api.control, workspace, 0, [
    { ownerTenantId: owner, chatKey: api.chatKeys[0]!, memoryId: target.id },
  ]);
  await cacheOptions(api.control, workspace, 1, [
    { ownerTenantId: owner, chatKey: api.chatKeys[0]!, memoryId: bystander.id },
  ]);
  // A workspace member and an outsider cannot delete it; neither learns whether it exists.
  for (const user of [1, 2])
    expect(await remove(user, target.id)).toEqual({
      status: 404,
      body: { kind: "not_found" },
    });
  expect(await remove(0, "no-such-memory")).toEqual({
    status: 404,
    body: { kind: "not_found" },
  });
  expect((await ownerBrowse(api.chatKeys[0]!)).get(target.id)?.status).toBe(
    "active",
  );
  expect(await cachedTargets(api.control, workspace, [0, 1])).toEqual([0, 1]);
  // The owner's delete.
  expect(await remove(0, target.id)).toEqual({
    status: 200,
    body: { kind: "deleted" },
  });
  const deleted = (await ownerBrowse(api.chatKeys[0]!)).get(target.id);
  expect(deleted).toMatchObject({
    status: "invalidated",
    reasons: ["user_deleted"],
    text: target.content,
  });
  // The member browses the owner's shared assignment and sees it invalidated too.
  const assignments = await call(
    1,
    SharedAssignmentsResult,
    `/v2/groups/${workspace}/assignments?limit=100`,
  );
  if (assignments.body.kind !== "assignments") throw new Error("assignments");
  let seen: string[] = [];
  for (const item of assignments.body.items.filter(
    (candidate) => candidate.memberTenantId === owner,
  )) {
    let cursor = "";
    for (;;) {
      const page = await call(
        1,
        GroupMemoriesResult,
        `/v2/groups/${workspace}/assignments/${item.assignmentId}/memories?limit=100${cursor}`,
      );
      if (page.body.kind !== "memories") throw new Error(page.body.kind);
      seen = seen.concat(
        page.body.items
          .filter((memory) => memory.reasons.includes("user_deleted"))
          .map((memory) => memory.id),
      );
      if (page.body.next === null) break;
      cursor = `&cursor=${encodeURIComponent(page.body.next)}`;
    }
  }
  expect(seen).toEqual([target.id]);
  // Its message no longer has a valid memory; the neighbour's does.
  const after = await sources(0, api.chatKeys[0]!, [
    message(target),
    message(bystander),
  ]);
  if (after.body.kind !== "sources") throw new Error(after.body.kind);
  expect(after.body.items.map((item) => item.count)).toEqual([0, 1]);
  // apply_outbox drops the options that cite the memory and keeps the neighbour's, and the marker stops a stale write.
  await api.until(
    async () =>
      (await cachedTargets(api.control, workspace, [0, 1])).length === 1,
  );
  expect(await cachedTargets(api.control, workspace, [0, 1])).toEqual([1]);
  expect(
    await api.control.db
      .selectFrom("invalidated_memories")
      .select(["owner_tenant_id", "memory_id"])
      .where("memory_id", "=", target.id)
      .execute(),
  ).toEqual([{ owner_tenant_id: owner, memory_id: target.id }]);
  // A repeat answers the same and writes nothing more.
  expect(await remove(0, target.id)).toEqual({
    status: 200,
    body: { kind: "deleted" },
  });
  const tenants = await openFileTenants(api.tenantsRoot, EMBEDDING_DIMS);
  try {
    expect(
      await tenants.read(owner, (db) =>
        db
          .selectFrom("memory_invalidations")
          .select("reason")
          .where("memory_id", "=", target.id)
          .execute(),
      ),
    ).toEqual([{ reason: "user_deleted" }]);
    expect(
      await tenants.read(owner, (db) =>
        db
          .selectFrom("memories")
          .select("id")
          .where("id", "=", target.id)
          .execute(),
      ),
    ).toHaveLength(1);
  } finally {
    await tenants.close();
  }
});

test("clear: only the chat's owner starts it, it invalidates every valid memory of the chat in batches and no other chat's, and its progress and the caches follow", async () => {
  const cited = [history[40]!, history[900]!];
  await cacheOptions(
    api.control,
    workspace,
    2,
    cited.map((row) => ({
      ownerTenantId: owner,
      chatKey: api.chatKeys[0]!,
      memoryId: row.id,
    })),
  );
  await cacheOptions(api.control, workspace, 3, [
    { ownerTenantId: owner, chatKey: SECOND_CHAT, memoryId: second[0]!.id },
  ]);
  // A member shows another chat; a chat nobody registered is nobody's.
  expect(await clear(1, api.chatKeys[0]!)).toEqual({
    status: 404,
    body: { kind: "not_found" },
  });
  expect(await clear(0, UNREGISTERED)).toEqual({
    status: 404,
    body: { kind: "not_found" },
  });
  // An outsider registered a chat under the same key: their clear opens only their own, empty, tenant.
  const theirs = await clear(2, api.chatKeys[0]!);
  expect(theirs.status).toBe(202);
  if (theirs.body.kind !== "started") throw new Error(theirs.body.kind);
  const theirJob = theirs.body.jobId;
  await api.until(async () => {
    const status = await progress(2, theirJob);
    return status.body.kind === "status" && status.body.state === "done";
  });
  expect(
    [...(await ownerBrowse(api.chatKeys[0]!)).values()].filter((memory) =>
      memory.reasons.includes("user_deleted"),
    ).length,
  ).toBe(1);
  // The outsider's clear told the outsider about their own chat and nobody in the workspace.
  expect(await clearEntries(2)).toEqual([
    { kind: "chat_memories", chatKey: api.chatKeys[0]! },
  ]);
  expect(await clearEntries(0)).toEqual([]);
  expect(await clearEntries(1)).toEqual([]);
  // The owner's.
  const started = await clear(0, api.chatKeys[0]!);
  expect(started.status).toBe(202);
  if (started.body.kind !== "started") throw new Error(started.body.kind);
  const { jobId } = started.body;
  // Only its owner reads its progress.
  for (const user of [1, 2])
    expect((await progress(user, jobId)).body).toEqual({ kind: "not_found" });
  await api.until(async () => {
    const status = await progress(0, jobId);
    return status.body.kind === "status" && status.body.state === "done";
  });
  const final = await progress(0, jobId);
  expect(final.body).toEqual({
    kind: "status",
    state: "done",
    clearedCount: COUNT - 2 - 1,
  });
  expect((await progress(0, "no-such-job")).body).toEqual({
    kind: "not_found",
  });
  // The clear's end reached the owner by chat and the workspace's member by workspace, never by the owner's
  // chat; the outsider heard nothing more.
  expect(await clearEntries(0)).toEqual([
    { kind: "chat_memories", chatKey: api.chatKeys[0]! },
  ]);
  expect(await clearEntries(1)).toEqual([
    { kind: "group_memories", groupId: workspace },
  ]);
  expect(await clearEntries(2)).toEqual([
    { kind: "chat_memories", chatKey: api.chatKeys[0]! },
  ]);
  // Every chat memory is now invalidated or superseded; the first batch never ran twice, and the second chat is untouched.
  const browsed = await ownerBrowse(api.chatKeys[0]!);
  const states = new Map<string, number>();
  for (const memory of browsed.values())
    states.set(
      `${memory.status}:${memory.reasons.join("+")}`,
      (states.get(`${memory.status}:${memory.reasons.join("+")}`) ?? 0) + 1,
    );
  expect(Object.fromEntries(states)).toEqual({
    // 1,200 − the superseded one − the one a deleted source invalidated − the one deleted before.
    "invalidated:user_deleted": COUNT - 3 + 1,
    "invalidated:source_deleted": 1,
    "superseded:": 1,
  });
  const untouched = await ownerBrowse(SECOND_CHAT);
  expect(
    [...untouched.values()].every((memory) => memory.status === "active"),
  ).toBe(true);
  // Nothing is left for the chat's messages, and the second chat's still has its memory.
  const now = await sources(0, api.chatKeys[0]!, [message(history[900]!)]);
  if (now.body.kind !== "sources") throw new Error(now.body.kind);
  expect(now.body.items[0]!.count).toBe(0);
  const kept = await sources(0, SECOND_CHAT, [message(second[0]!)]);
  if (kept.body.kind !== "sources") throw new Error(kept.body.kind);
  expect(kept.body.items[0]!.count).toBe(1);
  await api.until(
    async () =>
      (await cachedTargets(api.control, workspace, [2, 3])).length === 1,
  );
  expect(await cachedTargets(api.control, workspace, [2, 3])).toEqual([3]);
}, 120_000);

test("clear: a clear still running for the chat is the answer, however many ask", async () => {
  await api.control.run(
    sql`INSERT INTO jobs (id, kind, tenant_id, chat_key, idempotency_key, state, priority, max_attempts,
        run_after, lease_owner, lease_expires_at, payload, created_at, updated_at)
      VALUES ('running-clear', 'clear_chat_memories', ${owner}, ${SECOND_CHAT}, 'clear:running', 'leased', 0, 5,
        0, 'another-replica', 4000000000000, ${JSON.stringify({ tenantId: owner, chatKey: SECOND_CHAT })}, 1, 1)`,
  );
  for (let ask = 0; ask < 2; ask++)
    expect(await clear(0, SECOND_CHAT)).toEqual({
      status: 200,
      body: { kind: "existing", jobId: "running-clear" },
    });
  expect((await progress(0, "running-clear")).body).toEqual({
    kind: "status",
    state: "pending",
    clearedCount: 0,
  });
});
