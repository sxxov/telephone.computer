import { InvalidMemoriesRequest } from "@common/contracts/http/memories";
import { MemorySearchResult } from "@common/contracts/http/memory-search";
import { MEMORY_SEARCH_QUERY_MAX_LENGTH } from "@common/contracts/limits";
import { EMBED_TASK } from "@server/common/llm/tasks";
import { createLogger } from "@server/common/platform/logger";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { sql } from "kysely";
import {
  CHAT_B,
  CHAT_C,
  FALLBACK_NAME,
  MEMBER_NAME,
  MEMBER_CHAT,
  OUTSIDER_CHAT,
  startSearchWorld,
} from "../../support/memory-search-world";

// Memory search across a person's chats and the Spaces they belong to, over HTTP (P3-20, building on P3-05b).
// User 0 owns chat A (assigned to the workspace) and chat B (not); user 1 is in the workspace, shows chat A's
// conversation from their own chat, which they assign, and has a chat C they do not; user 2 is in no workspace
// with either. Chats A and the members' chat hold words in three languages; every chat holds a "dentist" memory.
const logger = createLogger({ service: "test", strict: true });
const A_TEXTS = [
  "Dentist appointment on Friday at 3pm",
  "Jumpa di kafé esok pagi",
  "Meeting at the KAFE tomorrow",
  "明天见",
  "我们明天见面吧",
];
const MEMBER_TEXTS = ["Dentist booked for Mei on Monday", "Mei likes tea"];
const B_TEXT = "Dentist secret surprise party";
const C_TEXT = "Dentist notes kept private";
const OUTSIDER_TEXT = "Dentist outsider note";
const GROCERIES = 230;
const SLOW_MS = 700;
const SPACE = "Synthetic paid device group";
// Slows the opening of a tenant: a member's read that outlasts its 300 ms bound is counted, not waited for.
let slowTenant: string | null = null;

let world: Awaited<ReturnType<typeof startSearchWorld>>;
let chatA: string;
let user0: string;
let user1: string;

beforeAll(async () => {
  world = await startSearchWorld(
    (chatKey) => [
      { user: 0, chatKey, texts: A_TEXTS },
      { user: 0, chatKey: CHAT_B, texts: [B_TEXT] },
      { user: 1, chatKey: MEMBER_CHAT, texts: MEMBER_TEXTS },
      { user: 1, chatKey: CHAT_C, texts: [C_TEXT] },
      { user: 2, chatKey: OUTSIDER_CHAT, texts: [OUTSIDER_TEXT] },
      {
        user: 2,
        chatKey: OUTSIDER_CHAT,
        name: "groceries",
        texts: Array.from(
          { length: GROCERIES },
          (_, n) => `Groceries list ${n}`,
        ),
      },
    ],
    {
      tenantProvider: (files) => ({
        resolve: async (tenantId, access) => {
          if (tenantId === slowTenant)
            await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
          return files.resolve(tenantId, access);
        },
      }),
    },
  );
  chatA = world.api.chatKeys[0]!;
  user0 = world.api.users[0]!.userId;
  user1 = world.api.users[1]!.userId;
}, 180_000);

afterAll(async () => {
  await world.api.cleanup();
});

const path = (q: string | null, extra = "") => {
  const parts = [q === null ? "" : `q=${encodeURIComponent(q)}`, extra].filter(
    (part) => part !== "",
  );
  return `/v2/memories/search${parts.length === 0 ? "" : `?${parts.join("&")}`}`;
};

/** A search as `user`: its memories, or a failure. */
async function search(user: number, q: string | null, extra = "") {
  const answer = await world.call(user, MemorySearchResult, path(q, extra));
  if (answer.body.kind !== "memories") throw new Error(answer.body.kind);
  return { status: answer.status, ...answer.body };
}

const texts = (items: readonly r<{ text: string }>[]) =>
  items.map((item) => item.text);

test("a member's slow tenant is counted in coverage, and their own memories are still answered", async () => {
  slowTenant = user0;
  try {
    const started = performance.now();
    const found = await search(1, "Dentist");
    logger.info("memory.search_slow_member", {
      durationMs: Math.round(performance.now() - started),
    });
    expect(found.coverage).toEqual({
      sharedMembers: 1,
      sharedMembersRead: 0,
      truncated: false,
    });
    expect(new Set(texts(found.items))).toEqual(
      new Set([...MEMBER_TEXTS, C_TEXT]),
    );
  } finally {
    slowTenant = null;
  }
});

test("a search reads all of the caller's chats and the Spaces' shared memories at once, each result naming its owner, chat and Space", async () => {
  const before = (await world.searchUsage(0)).length;
  const found = await search(0, "Dentist");
  expect(found.status).toBe(200);
  // One embedding for the whole search, however many chats and members it reads.
  const usage = await world.searchUsage(0);
  expect(usage).toHaveLength(before + 1);
  expect(
    usage.every(
      (row) =>
        row.task === "embed" &&
        row.model === EMBED_TASK.model &&
        row.group_id === null &&
        row.input_tokens === 8,
    ),
  ).toBe(true);
  expect(found.coverage).toEqual({
    sharedMembers: 1,
    sharedMembersRead: 1,
    truncated: false,
  });
  // Chat A's 5, chat B's 1 and what user 1 shares: their assigned chat's 2, not chat C.
  expect(found.items).toHaveLength(5 + 1 + 2);
  expect(found.next).toBeNull();
  // The three that hold the word lead; nothing of user 1's unassigned chat C or user 2 is there.
  expect(new Set(texts(found.items.slice(0, 3)))).toEqual(
    new Set([A_TEXTS[0]!, B_TEXT, MEMBER_TEXTS[0]!]),
  );
  expect(texts(found.items)).not.toContain(C_TEXT);
  expect(texts(found.items)).not.toContain(OUTSIDER_TEXT);
  const by = (text: string) => found.items.find((item) => item.text === text)!;
  expect(by(A_TEXTS[0]!)).toMatchObject({
    owner: { kind: "own" },
    chat: { key: chatA, network: "whatsapp" },
    space: { id: world.api.groupId, name: SPACE },
    status: "active",
    replacedBy: null,
  });
  // Chat B is not shared with any Space.
  expect(by(B_TEXT)).toMatchObject({
    owner: { kind: "own" },
    chat: { key: CHAT_B, network: "whatsapp" },
    space: null,
  });
  // User 1's memory: named by the stable fallback (they have no name) and by owner id, shown in user 0's own
  // chat of the same conversation, shared through the workspace.
  expect(by(MEMBER_TEXTS[0]!)).toMatchObject({
    owner: { kind: "member", tenantId: user1, name: FALLBACK_NAME },
    chat: { key: chatA, network: "whatsapp" },
    space: { id: world.api.groupId, name: SPACE },
  });
  expect(JSON.stringify(found)).not.toContain("speaker-");
});

test("a member reads what the others assigned and not what they kept; an outsider reads only their own", async () => {
  const member = await search(1, "Dentist");
  // Their chat's 2, chat C's 1, and user 0's assigned chat A (5), not chat B.
  expect(member.items).toHaveLength(2 + 1 + 5);
  expect(texts(member.items)).not.toContain(B_TEXT);
  const theirs = member.items.find((item) => item.text === A_TEXTS[0])!;
  expect(theirs).toMatchObject({
    // User 0 goes by a name, which the member sees.
    owner: { kind: "member", tenantId: user0, name: MEMBER_NAME },
    chat: { key: MEMBER_CHAT, network: "whatsapp" },
    space: { id: world.api.groupId, name: SPACE },
  });
  const own = member.items.find((item) => item.text === C_TEXT)!;
  expect(own).toMatchObject({
    owner: { kind: "own" },
    chat: { key: CHAT_C },
    space: null,
  });
  const outsider = await search(2, "Dentist");
  expect(outsider.coverage).toEqual({
    sharedMembers: 0,
    sharedMembersRead: 0,
    truncated: false,
  });
  expect(outsider.items[0]!.text).toBe(OUTSIDER_TEXT);
  expect(outsider.items.every((item) => item.owner.kind === "own")).toBe(true);
});

test("a search scoped to one chat reads it and the same conversation as members show it, and finds words in three languages", async () => {
  const scoped = await search(1, "Dentist", `chatKey=${MEMBER_CHAT}`);
  expect(new Set(texts(scoped.items))).toEqual(
    new Set([...MEMBER_TEXTS, ...A_TEXTS]),
  );
  const mine = await search(0, "Dentist", `chatKey=${chatA}`);
  expect(new Set(texts(mine.items))).toEqual(
    new Set([...A_TEXTS, ...MEMBER_TEXTS]),
  );
  // Chat B shows another conversation: only its own memory.
  expect(
    texts((await search(0, "Dentist", `chatKey=${CHAT_B}`)).items),
  ).toEqual([B_TEXT]);
  for (const [q, expected] of [
    ["kafe", [A_TEXTS[1]!, A_TEXTS[2]!]],
    ["明天见", [A_TEXTS[3]!, A_TEXTS[4]!]],
  ] as const) {
    const found = await search(0, q, `chatKey=${chatA}`);
    expect(new Set(texts(found.items.slice(0, 2)))).toEqual(new Set(expected));
  }
});

test("access that ends ends the answer: an unassigned chat, a paused workspace and a member who left share nothing", async () => {
  const shared = async () => {
    const found = await search(1, "Dentist");
    return found.items.filter((item) => item.owner.kind === "member").length;
  };
  expect(await shared()).toBe(5);
  const assignment = await world.api.control.db
    .selectFrom("group_assignments")
    .selectAll()
    .where("group_id", "=", world.api.groupId)
    .where("owner_tenant_id", "=", user0)
    .where("chat_key", "=", chatA)
    .executeTakeFirstOrThrow();
  await world.act(
    sql`DELETE FROM group_assignments WHERE id = ${assignment.id}`,
  );
  expect(await shared()).toBe(0);
  await world.api.control.run(
    world.api.control.db.insertInto("group_assignments").values(assignment),
  );
  expect(await shared()).toBe(5);
  await world.act(
    sql`UPDATE groups SET status = 'paused' WHERE id = ${world.api.groupId}`,
  );
  expect(await shared()).toBe(0);
  await world.act(
    sql`UPDATE groups SET status = 'active' WHERE id = ${world.api.groupId}`,
  );
  await world.act(
    sql`DELETE FROM group_members WHERE group_id = ${world.api.groupId} AND tenant_id = ${user0}`,
  );
  const left = await search(1, "Dentist");
  expect(left.items.filter((item) => item.owner.kind === "member")).toEqual([]);
  expect(left.coverage.sharedMembers).toBe(0);
  await world.act(
    sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at) VALUES (${world.api.groupId}, ${user0}, 'owner', 1000)`,
  );
  expect(await shared()).toBe(5);
});

test("results page by rank without gaps or repeats, up to the depth a search reaches", async () => {
  const before = (await world.searchUsage(2)).length;
  const first = await search(2, "Groceries", "limit=100");
  expect(first.items).toHaveLength(100);
  expect(first.next).toBe("r.100");
  const second = await search(2, "Groceries", "limit=100&cursor=r.100");
  expect(second.items).toHaveLength(100);
  // 230 memories match, but a search reaches the best 200.
  expect(second.next).toBeNull();
  const ids = [...first.items, ...second.items].map((item) => item.id);
  expect(new Set(ids).size).toBe(200);
  expect(
    [...first.items, ...second.items].every((item) =>
      item.text.startsWith("Groceries list"),
    ),
  ).toBe(true);
  // Smaller pages read the same ranking.
  const small = await search(2, "Groceries", "limit=7&cursor=r.14");
  expect(small.items.map((item) => item.id)).toEqual(ids.slice(14, 21));
  expect(small.next).toBe("r.21");
  // Each page is one embedding.
  expect(await world.searchUsage(2)).toHaveLength(before + 3);
});

test("a query with nothing to search for finds nothing and costs no embedding", async () => {
  const before = await world.searchUsage(0);
  const found = await search(0, "!!! ？");
  expect(found).toMatchObject({ items: [], next: null });
  expect(await world.searchUsage(0)).toEqual(before);
});

test("a request that is not strictly valid is refused", async () => {
  const long = "a".repeat(MEMORY_SEARCH_QUERY_MAX_LENGTH + 1);
  const position = "2026-10-01T00:00:00.000Z.1000.memory-1";
  for (const bad of [
    path(long),
    "/v2/memories/search?q=",
    `${path("kafe")}&q=again`,
    `${path("kafe")}&extra=1`,
    `${path("kafe")}&chatKey=short`,
    `${path("kafe")}&limit=0`,
    `${path("kafe")}&limit=101`,
    // A cursor belongs to the mode that gave it, and a rank cannot pass the depth.
    `${path("kafe")}&cursor=${position}`,
    "/v2/memories/search?cursor=r.5",
    `${path("kafe")}&cursor=r.200`,
    `${path("kafe")}&cursor=r.x`,
  ]) {
    const refused = await world.call(0, InvalidMemoriesRequest, bad);
    expect([bad, refused.status, refused.body]).toEqual([
      bad,
      400,
      { kind: "invalid_request" },
    ]);
  }
  const longest = await world.call(
    0,
    MemorySearchResult,
    path("a".repeat(MEMORY_SEARCH_QUERY_MAX_LENGTH)),
  );
  expect(longest.status).toBe(200);
});
