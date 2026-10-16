import {
  MemorySearchResult,
  MemoryByIdResult,
} from "@common/contracts/http/memory-search";
import { RememberMessageResult } from "@common/contracts/http/memory-remember";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "kysely";
import { chatHistory, historyCitation } from "../../support/memory-history";
import {
  CHAT_B,
  CHAT_C,
  FALLBACK_NAME,
  MEMBER_NAME,
  MEMBER_CHAT,
  putHistory,
  startSearchWorld,
} from "../../support/memory-search-world";

// One memory read by id, and the newest memories, over HTTP (P3-20). The users and chats are those of the
// memory search tests; every memory has a history, a citation and no vector.
const SPACE = "Synthetic paid device group";

let world: Awaited<ReturnType<typeof startSearchWorld>>;
let chatA: string;
let user0: string;
let user1: string;
let mine: ReturnType<typeof chatHistory>;
let secret: ReturnType<typeof chatHistory>;
let theirs: ReturnType<typeof chatHistory>;
let kept: ReturnType<typeof chatHistory>;

beforeAll(async () => {
  world = await startSearchWorld(() => []);
  const { api } = world;
  chatA = api.chatKeys[0]!;
  user0 = api.users[0]!.userId;
  user1 = api.users[1]!.userId;
  // Chat A's memories are at even minutes, user 1's shared chat's at odd ones, so the newest list interleaves.
  mine = chatHistory("a", chatA, 12, (index) => index * 2);
  theirs = chatHistory("m", MEMBER_CHAT, 4, (index) => index * 2 + 1);
  secret = chatHistory("b", CHAT_B, 3, (index) => index + 100);
  kept = chatHistory("c", CHAT_C, 2, (index) => index + 100);
  await putHistory(api.tenantsRoot, user0, {
    memories: [...mine, ...secret],
    supersessions: [{ oldMemoryId: mine[2]!.id, newMemoryId: mine[9]!.id }],
    invalidations: [{ memoryId: mine[4]!.id, reason: "source_deleted" }],
  });
  await putHistory(api.tenantsRoot, user1, { memories: [...theirs, ...kept] });
}, 180_000);

afterAll(async () => {
  await world.api.cleanup();
});

const read = async (user: number, id: string, owner?: string) =>
  (
    await world.call(
      user,
      MemoryByIdResult,
      `/v2/memories/${id}${owner === undefined ? "" : `?owner=${owner}`}`,
    )
  ).body;

test("the caller reads their own memories in any state, with citations, owner, chat and Space", async () => {
  const active = await read(0, mine[0]!.id);
  expect(active).toEqual({
    kind: "memory",
    memory: {
      id: mine[0]!.id,
      text: mine[0]!.content,
      sourceStartAt: mine[0]!.sourceStartAt,
      sourceEndAt: mine[0]!.sourceEndAt,
      status: "active",
      supersededBy: [],
      replacedBy: null,
      reasons: [],
      owner: { kind: "own" },
      chat: { key: chatA, network: "whatsapp" },
      space: { id: world.api.groupId, name: SPACE },
      citations: [
        {
          sourceMessageId: historyCitation(mine[0]!).sourceMessageId,
          sentAt: historyCitation(mine[0]!).sentAt,
        },
      ],
    },
  });
  // Replaced: what replaced it, with its text. Invalidated: why. A chat no Space shares: no Space.
  expect(await read(0, mine[2]!.id)).toMatchObject({
    kind: "memory",
    memory: {
      status: "superseded",
      supersededBy: [mine[9]!.id],
      replacedBy: { id: mine[9]!.id, text: mine[9]!.content },
    },
  });
  expect(await read(0, mine[4]!.id)).toMatchObject({
    kind: "memory",
    memory: {
      status: "invalidated",
      reasons: ["source_deleted"],
      replacedBy: null,
    },
  });
  expect(await read(0, secret[0]!.id)).toMatchObject({
    kind: "memory",
    memory: { chat: { key: CHAT_B }, space: null },
  });
});

test("a member reads another member's memory of a chat they assigned, named by its owner; anything else is not found", async () => {
  const shared = await read(1, mine[0]!.id, user0);
  expect(shared).toMatchObject({
    kind: "memory",
    memory: {
      id: mine[0]!.id,
      owner: { kind: "member", tenantId: user0, name: MEMBER_NAME },
      // User 1 shows the same conversation from their own chat.
      chat: { key: MEMBER_CHAT, network: "whatsapp" },
      space: { id: world.api.groupId, name: SPACE },
    },
  });
  // Citations are ids and times: no revision, no message.
  expect(JSON.stringify(shared)).not.toContain("original");
  expect(await read(0, theirs[0]!.id, user1)).toMatchObject({
    kind: "memory",
    memory: {
      owner: { kind: "member", tenantId: user1, name: FALLBACK_NAME },
    },
  });
  const notFound = { kind: "not_found" } as const;
  for (const [user, id, owner] of [
    // The owner's chat B is not assigned; user 1's chat C is not either.
    [1, secret[0]!.id, user0],
    [0, kept[0]!.id, user1],
    // Not under the right owner, or with no owner (the caller's own database only).
    [1, mine[0]!.id, undefined],
    [1, mine[0]!.id, user1],
    [1, theirs[0]!.id, user0],
    // An outsider, whoever they name.
    [2, mine[0]!.id, user0],
    [2, mine[0]!.id, user1],
    [2, mine[0]!.id, undefined],
    [1, "no-such-memory", user0],
    [0, "no-such-memory", undefined],
  ] as const)
    expect([user, id, owner, await read(user, id, owner)]).toEqual([
      user,
      id,
      owner,
      notFound,
    ]);
});

test("a shared memory is gone from its readers when its chat is unassigned, the workspace pauses, or the owner leaves", async () => {
  const readable = async () =>
    (await read(1, mine[0]!.id, user0)).kind === "memory";
  expect(await readable()).toBe(true);
  const assignment = await world.api.control.db
    .selectFrom("group_assignments")
    .selectAll()
    .where("owner_tenant_id", "=", user0)
    .where("chat_key", "=", chatA)
    .executeTakeFirstOrThrow();
  await world.act(
    sql`DELETE FROM group_assignments WHERE id = ${assignment.id}`,
  );
  expect(await readable()).toBe(false);
  await world.api.control.run(
    world.api.control.db.insertInto("group_assignments").values(assignment),
  );
  expect(await readable()).toBe(true);
  await world.act(
    sql`UPDATE groups SET status = 'paused' WHERE id = ${world.api.groupId}`,
  );
  expect(await readable()).toBe(false);
  await world.act(
    sql`UPDATE groups SET status = 'active' WHERE id = ${world.api.groupId}`,
  );
  await world.act(
    sql`DELETE FROM group_members WHERE group_id = ${world.api.groupId} AND tenant_id = ${user0}`,
  );
  expect(await readable()).toBe(false);
  // The owner always reads their own.
  expect((await read(0, mine[0]!.id)).kind).toBe("memory");
  await world.act(
    sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at) VALUES (${world.api.groupId}, ${user0}, 'owner', 1000)`,
  );
  expect(await readable()).toBe(true);
});

/** Newest first: by evidence time, then commit time, then id. */
function newestFirst(
  rows: readonly r<{ id: string; sourceStartAt: string; createdAt: number }>[],
) {
  return [...rows]
    .sort(
      (a, b) =>
        b.sourceStartAt.localeCompare(a.sourceStartAt) ||
        b.createdAt - a.createdAt ||
        b.id.localeCompare(a.id),
    )
    .map((row) => row.id);
}

/** Every page of the newest memories as `user`, with the pages' sizes. */
async function newest(user: number, extra = "", limit = 5) {
  const items = [];
  const sizes = [];
  let cursor = "";
  for (;;) {
    const page = await world.call(
      user,
      MemorySearchResult,
      `/v2/memories/search?limit=${limit}${extra}${cursor}`,
    );
    if (page.body.kind !== "memories") throw new Error(page.body.kind);
    items.push(...page.body.items);
    sizes.push(page.body.items.length);
    if (page.body.next === null) return { items, sizes, body: page.body };
    cursor = `&cursor=${encodeURIComponent(page.body.next)}`;
  }
}

test("the newest memories merge the caller's with their Spaces', newest first in pages, replaced ones with their replacement, never invalidated or unshared ones, and cost no embedding", async () => {
  const usage = (await world.searchUsage(0)).length;
  const found = await newest(0);
  // Chat A's 11 valid, chat B's 3, and user 1's shared chat's 4: not their chat C.
  const expected = newestFirst([
    ...mine.filter((row) => row.id !== mine[4]!.id),
    ...secret,
    ...theirs,
  ]);
  expect(found.items.map((item) => item.id)).toEqual(expected);
  expect(found.sizes).toEqual([5, 5, 5, 3]);
  const replaced = found.items.find((item) => item.id === mine[2]!.id)!;
  expect(replaced).toMatchObject({
    status: "superseded",
    replacedBy: { id: mine[9]!.id, text: mine[9]!.content },
  });
  expect(found.items.filter((item) => item.replacedBy !== null)).toHaveLength(
    1,
  );
  expect(found.body.coverage).toEqual({
    sharedMembers: 1,
    sharedMembersRead: 1,
    truncated: false,
  });
  expect(await world.searchUsage(0)).toHaveLength(usage);
  // User 1 reads chat A's valid memories (11), their chats' 4 and 2, and not chat B.
  const member = await newest(1, "", 100);
  expect(member.items.map((item) => item.id)).toEqual(
    newestFirst([
      ...mine.filter((row) => row.id !== mine[4]!.id),
      ...theirs,
      ...kept,
    ]),
  );
  // One chat: it and the same conversation as members show it.
  const scoped = await newest(1, `&chatKey=${MEMBER_CHAT}`, 100);
  expect(scoped.items.map((item) => item.id)).toEqual(
    newestFirst([...mine.filter((row) => row.id !== mine[4]!.id), ...theirs]),
  );
  // Someone in no workspace with anyone reads nothing of theirs.
  expect((await newest(2)).items).toEqual([]);
});

test("remembering a message that already has a valid memory of the caller's answers that memory and makes no request", async () => {
  const remember = (user: number, chatKey: string, sourceMessageId: string) =>
    world.call(user, RememberMessageResult, "/v2/memories/remember", {
      chatKey,
      sourceMessageId,
    });
  const before = await world.api.control.db
    .selectFrom("remember_requests")
    .select("id")
    .execute();
  const had = await remember(
    0,
    chatA,
    historyCitation(mine[0]!).sourceMessageId,
  );
  expect(had).toEqual({
    status: 200,
    body: { kind: "already_remembered", memoryId: mine[0]!.id },
  });
  // Asking again, or after the memory was replaced by one citing another message, is no new request.
  expect(
    (await remember(0, chatA, historyCitation(mine[0]!).sourceMessageId)).body,
  ).toEqual({ kind: "already_remembered", memoryId: mine[0]!.id });
  expect(
    await world.api.control.db
      .selectFrom("remember_requests")
      .select("id")
      .execute(),
  ).toEqual(before);
  // A message whose only memory was replaced, invalidated or never made is asked for as before.
  for (const sourceMessageId of [
    historyCitation(mine[2]!).sourceMessageId,
    historyCitation(mine[4]!).sourceMessageId,
    "message-without-a-memory",
  ]) {
    const asked = await remember(0, chatA, sourceMessageId);
    expect(asked.status).toBe(201);
    expect(asked.body).toMatchObject({ kind: "requested", status: "pending" });
  }
  // Another member's memory of the message does not count: it must be the caller's own.
  const shared = await remember(
    1,
    MEMBER_CHAT,
    historyCitation(mine[0]!).sourceMessageId,
  );
  expect(shared.body.kind).toBe("requested");
  // A chat the caller never registered is not found, whatever memories exist.
  expect(
    (
      await remember(
        0,
        "f".repeat(64),
        historyCitation(mine[0]!).sourceMessageId,
      )
    ).body,
  ).toEqual({ kind: "not_found" });
});
