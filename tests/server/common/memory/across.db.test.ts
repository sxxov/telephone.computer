import { MEMORY_SEARCH_DEPTH_MAX } from "@common/contracts/limits";
import { MEMORY_ACROSS_POLICY } from "@server/api/limits";
import type { ControlDb } from "@server/common/control-db/client";
import { createMemoryActionQueries } from "@server/common/control-db/queries/memory-actions";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import {
  memoryAcross,
  newestAcross,
  searchAcross,
  type AcrossContext,
  type AcrossFound,
  type FoundMemory,
} from "@server/common/memory/across";
import { vectorBytes } from "@server/common/memory/vectors";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { chatHistory, seedHistory } from "../../../support/memory-history";
import {
  searchChatKey,
  type SearchOwner,
} from "../../../support/group-search-fixture";
import {
  SEARCH_GROUP,
  startGroupSearch,
} from "../../../support/group-search-harness";
import {
  EMBEDDING_MODEL,
  isotropicEmbeddings,
  openFileTenants,
} from "../../../support/owner-memories";

// Memories across everything a person may read (P3-20): their own database over every chat, and the members
// sharing chats with them through an active workspace, over the chats those members assigned.
const CANONICAL = "9".repeat(64);
const chat = searchChatKey;
// Chats are seeded in order assigned, unassigned, unregistered; memory `n` of an owner sits in chat `n % chats`.
const OWNERS: readonly SearchOwner[] = [
  { tenantId: "me", assigned: [chat(0, 0)], unassigned: [chat(0, 1)] },
  { tenantId: "bob", assigned: [chat(1, 0)], unassigned: [chat(1, 1)] },
  {
    tenantId: "carol",
    assigned: [chat(2, 0), chat(2, 1)],
    unassigned: [],
    unregistered: [chat(2, 2)],
    selectAll: true,
  },
  { tenantId: "erin", assigned: [], unassigned: [chat(3, 0)] },
  // Not in the workspace once the test has removed them: has memories, shares nothing.
  { tenantId: "mallory", assigned: [chat(4, 0)], unassigned: [] },
];
const PER_CHAT = 5;
const SLOW_MS = 600;
const never = new AbortController().signal;

async function start(policy: Partial<AcrossContext["policy"]> = {}) {
  const search = await startGroupSearch({ owners: OWNERS, perChat: PER_CHAT });
  await run(search, sql`DELETE FROM group_members WHERE tenant_id = 'mallory'`);
  let before = async (_tenantId: string) => undefined as void;
  const context: AcrossContext = {
    access: createMemoryActionQueries(search.control, {
      requiredSchemaVersion: 1,
    }),
    read: async (tenantId, signal, work) => {
      await before(tenantId);
      const read = await search.pool.read(tenantId, signal, (db) => work(db));
      return read.kind === "ready"
        ? { kind: "ready", value: read.value }
        : { kind: "tenant_unavailable" };
    },
    logger: search.logger,
    policy: { ...MEMORY_ACROSS_POLICY, ...policy },
  };
  const vector = vectorBytes(isotropicEmbeddings(EMBEDDING_DIMS, 5)(0));
  const scope = (actor: string, chatKey: string | null = null) => ({
    actor,
    ownReady: true,
    chatKey,
    signal: never,
    deadline: AbortSignal.timeout(60_000),
  });
  return {
    ...search,
    context,
    scope,
    /** Runs `step(tenantId)` ahead of each tenant read. */
    ahead(step: (tenantId: string) => Promise<void>) {
      before = step;
    },
    search: (
      actor: string,
      text: string,
      page: r<{ offset: number; limit: number }>,
      chatKey: string | null = null,
    ) =>
      searchAcross(context, {
        ...scope(actor, chatKey),
        vector,
        model: EMBEDDING_MODEL,
        text,
        ...page,
      }),
  };
}

const run = (
  search: r<{ control: ControlDb }>,
  query: Parameters<ControlDb["run"]>[0],
) => search.control.withWriteRetry(() => search.control.run(query), never);

function found(
  answer: r<Awaited<ReturnType<typeof searchAcross>>>,
): r<AcrossFound> {
  if (answer.kind !== "found") throw new Error(answer.kind);
  return answer;
}

const placeOf = (memory: r<FoundMemory>) =>
  `${memory.tenantId}/${memory.chatKey}`;

test("a search reads the caller's every chat and each member's assigned chats only: unassigned, unregistered and non-members' memories are absent", async () => {
  const search = await start();
  try {
    const own = found(
      await search.search("me", "000000", { offset: 0, limit: 100 }),
    );
    // me: 10 memories in 2 chats; bob: 5 of his assigned chat's; carol: Select All covers her 2 registered
    // chats (10), not the third (5, unregistered); erin assigned nothing; mallory left the workspace.
    expect(own.items).toHaveLength(25);
    const places = new Set(own.items.map(placeOf));
    expect(places).toEqual(
      new Set([
        `me/${chat(0, 0)}`,
        `me/${chat(0, 1)}`,
        `bob/${chat(1, 0)}`,
        `carol/${chat(2, 0)}`,
        `carol/${chat(2, 1)}`,
      ]),
    );
    expect(own.coverage).toEqual({
      sharedMembers: 2,
      sharedMembersRead: 2,
      truncated: false,
    });
    // The words match the first memory of each of the three readable tenants: they head the list.
    expect(
      own.items
        .slice(0, 3)
        .map((item) => item.id)
        .sort(),
    ).toEqual(["bob-memory-000000", "carol-memory-000000", "me-memory-000000"]);
    // Everything carries its owner's tenant, text and citations: ids and times, never a message.
    for (const item of own.items) {
      expect(item.status).toBe("active");
      expect(item.text).toContain(item.id);
      expect(item.citations).toEqual([
        { sourceMessageId: `message-${item.id}`, sentAt: expect.any(String) },
      ]);
    }
    // An outsider sees only their own memories, and no one else's.
    const outsider = found(
      await search.search("mallory", "000000", { offset: 0, limit: 100 }),
    );
    expect(new Set(outsider.items.map(placeOf))).toEqual(
      new Set([`mallory/${chat(4, 0)}`]),
    );
    expect(outsider.coverage.sharedMembers).toBe(0);
    // Erin assigned nothing, yet reads what the others share: my chat's 5, bob's 5 and carol's 10.
    const erin = found(
      await search.search("erin", "000000", { offset: 0, limit: 100 }),
    );
    expect(erin.items.filter((item) => item.tenantId !== "erin")).toHaveLength(
      20,
    );
    expect(erin.items.filter((item) => item.tenantId === "erin")).toHaveLength(
      5,
    );
  } finally {
    await search.cleanup();
  }
});

test("a search scoped to one chat reads it, and the same conversation as the members who share it show it", async () => {
  const search = await start();
  try {
    await run(
      search,
      sql`UPDATE chats SET canonical_chat_id = ${CANONICAL}
        WHERE chat_key IN (${chat(0, 0)}, ${chat(1, 0)}, ${chat(2, 0)})`,
    );
    const scoped = found(
      await search.search(
        "me",
        "000000",
        { offset: 0, limit: 100 },
        chat(0, 0),
      ),
    );
    // Not my other chat, not bob's other chat, not carol's second chat (another conversation).
    expect(new Set(scoped.items.map(placeOf))).toEqual(
      new Set([`me/${chat(0, 0)}`, `bob/${chat(1, 0)}`, `carol/${chat(2, 0)}`]),
    );
    expect(scoped.coverage.sharedMembers).toBe(2);
  } finally {
    await search.cleanup();
  }
});

test("pages follow the ranking without gaps or repeats, end at the last memory, and never pass the depth", async () => {
  const search = await start();
  try {
    const everything = found(
      await search.search("me", "cafe", { offset: 0, limit: 100 }),
    );
    expect(everything.items).toHaveLength(25);
    expect(everything.next).toBeNull();
    const ids: string[] = [];
    let offset = 0;
    for (;;) {
      const page = found(
        await search.search("me", "cafe", { offset, limit: 7 }),
      );
      ids.push(...page.items.map((item) => item.id));
      if (page.next === null) break;
      expect(page.next).toBe(offset + 7);
      offset = page.next as number;
    }
    expect(ids).toEqual(everything.items.map((item) => item.id));
    expect(new Set(ids).size).toBe(25);
    // A shallower depth stops the pages there, although more memories match.
    const shallow = await start({ depthMax: 10 });
    try {
      const first = found(
        await shallow.search("me", "cafe", { offset: 0, limit: 6 }),
      );
      expect(first.next).toBe(6);
      const last = found(
        await shallow.search("me", "cafe", { offset: 6, limit: 6 }),
      );
      // 6 + 6 asks for 12; at most 10 are ranked: this page holds 4 and the next would pass the depth.
      expect(last.items).toHaveLength(4);
      expect(last.next).toBeNull();
    } finally {
      await shallow.cleanup();
    }
    expect(MEMORY_SEARCH_DEPTH_MAX).toBe(MEMORY_ACROSS_POLICY.depthMax);
  } finally {
    await search.cleanup();
  }
});

test("a slow member is counted in coverage and the rest are read; more members than a request reads are reported as truncated", async () => {
  const search = await start();
  try {
    search.ahead(async (tenantId) => {
      if (tenantId === "bob")
        await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
    });
    const slow = found(
      await search.search("me", "000000", { offset: 0, limit: 100 }),
    );
    expect(slow.coverage).toEqual({
      sharedMembers: 2,
      sharedMembersRead: 1,
      truncated: false,
    });
    expect(slow.items.some((item) => item.tenantId === "bob")).toBe(false);
    expect(slow.items.some((item) => item.tenantId === "carol")).toBe(true);
    expect(slow.items.filter((item) => item.tenantId === "me")).toHaveLength(
      10,
    );
    search.ahead(async () => undefined);
    const capped = await start({ maxMembers: 1 });
    try {
      const one = found(
        await capped.search("me", "000000", { offset: 0, limit: 100 }),
      );
      expect(one.coverage).toEqual({
        sharedMembers: 1,
        sharedMembersRead: 1,
        truncated: true,
      });
    } finally {
      await capped.cleanup();
    }
  } finally {
    await search.cleanup();
  }
});

test("a member who stops sharing while the members are read is dropped from the answer", async () => {
  const search = await start();
  try {
    // Carol withdraws her Select All the moment before her tenant is read; bob stays.
    search.ahead(async (tenantId) => {
      if (tenantId !== "carol") return;
      await run(
        search,
        sql`DELETE FROM group_assignments WHERE owner_tenant_id = 'carol'`,
      );
    });
    const answer = found(
      await search.search("me", "000000", { offset: 0, limit: 100 }),
    );
    expect(answer.items.some((item) => item.tenantId === "carol")).toBe(false);
    expect(answer.items.some((item) => item.tenantId === "bob")).toBe(true);
    expect(answer.coverage).toMatchObject({
      sharedMembers: 2,
      sharedMembersRead: 1,
    });
    // A paused workspace, a member who left and an inactive entitlement share nothing either.
    search.ahead(async () => undefined);
    for (const [change, restore] of [
      [
        sql`UPDATE groups SET status = 'paused'`,
        sql`UPDATE groups SET status = 'active'`,
      ],
      [
        sql`DELETE FROM group_members WHERE tenant_id = 'bob'`,
        sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at) VALUES (${SEARCH_GROUP}, 'bob', 'member', 1000)`,
      ],
    ] as const) {
      await run(search, change);
      const none = found(
        await search.search("me", "000000", { offset: 0, limit: 100 }),
      );
      expect(none.items.every((item) => item.tenantId === "me")).toBe(true);
      await run(search, restore);
    }
  } finally {
    await search.cleanup();
  }
});

/** Seeds history into bob's and my tenants: bob's newer by half a step, one memory replaced, one invalidated. */
async function seedHistories(root: string) {
  const mine = chatHistory("mine", chat(0, 0), 12, (index) => index * 2 + 1);
  const bobs = chatHistory("bobs", chat(1, 0), 12, (index) => index * 2 + 2);
  const hidden = chatHistory("hidden", chat(1, 1), 3, (index) => index + 100);
  const tenants = await openFileTenants(root, EMBEDDING_DIMS);
  try {
    await tenants.write("me", (_db, client) =>
      seedHistory(client, {
        memories: mine,
        supersessions: [{ oldMemoryId: mine[2]!.id, newMemoryId: mine[9]!.id }],
        invalidations: [{ memoryId: mine[4]!.id, reason: "source_deleted" }],
      }),
    );
    await tenants.write("bob", (_db, client) =>
      seedHistory(client, { memories: [...bobs, ...hidden] }),
    );
  } finally {
    await tenants.close();
  }
  return { mine, bobs };
}

test("the newest memories merge the caller's and the members' by evidence time, page by position, keep replaced ones with their replacement and leave invalidated and unshared ones out", async () => {
  const search = await start();
  try {
    const { mine, bobs } = await seedHistories(search.root);
    const pages: FoundMemory[] = [];
    let after:
      { sourceStartAt: string; recordedAt: number; id: string } | undefined;
    for (;;) {
      const page = await newestAcross(search.context, {
        ...search.scope("me"),
        ...(after === undefined ? {} : { after }),
        limit: 5,
      });
      if (page.kind !== "found") throw new Error(page.kind);
      expect(page.items.length).toBeLessThanOrEqual(5);
      pages.push(...page.items);
      if (page.next === null || typeof page.next === "number") break;
      after = page.next;
    }
    const ids = pages.map((memory) => memory.id);
    expect(new Set(ids).size).toBe(ids.length);
    // 12 of mine less the invalidated one, and bob's 12: his unassigned chat's 3 are not shared.
    const mineAndBobs = pages.filter(
      (memory) =>
        memory.id.startsWith("mine-") || memory.id.startsWith("bobs-"),
    );
    expect(mineAndBobs).toHaveLength(11 + 12);
    expect(ids.some((id) => id.startsWith("hidden-"))).toBe(false);
    expect(ids).not.toContain(mine[4]!.id);
    // Newest first across tenants: bob's last (time 24) heads my last (23).
    expect(mineAndBobs[0]!.id).toBe(bobs[11]!.id);
    expect(mineAndBobs[1]!.id).toBe(mine[11]!.id);
    for (let index = 1; index < pages.length; index++)
      expect(
        pages[index - 1]!.sourceStartAt.localeCompare(
          pages[index]!.sourceStartAt,
        ),
      ).toBeGreaterThanOrEqual(0);
    // A replaced memory stays with the text of what replaced it; the others have none.
    const replaced = pages.find((memory) => memory.id === mine[2]!.id)!;
    expect(replaced.status).toBe("superseded");
    expect(replaced.replacedBy).toEqual({
      id: mine[9]!.id,
      text: mine[9]!.content,
    });
    expect(
      pages
        .filter((memory) => memory.id !== mine[2]!.id)
        .every((memory) => memory.replacedBy === null),
    ).toBe(true);
  } finally {
    await search.cleanup();
  }
});

test("one memory is read from the caller's own database or a member's shared chats, in any state, and nowhere else", async () => {
  const search = await start();
  try {
    const { mine, bobs } = await seedHistories(search.root);
    const read = (
      actor: string,
      memoryId: string,
      owner: string | null,
      deadline = AbortSignal.timeout(60_000),
    ) =>
      memoryAcross(search.context, {
        actor,
        ownReady: true,
        memoryId,
        owner,
        signal: never,
        deadline,
      });
    const own = await read("me", mine[2]!.id, null);
    expect(own).toMatchObject({
      kind: "memory",
      memory: { id: mine[2]!.id, tenantId: "me", status: "superseded" },
    });
    const gone = await read("me", mine[4]!.id, null);
    expect(gone).toMatchObject({
      kind: "memory",
      memory: { status: "invalidated", reasons: ["source_deleted"] },
    });
    // A member's memory of a shared chat, named by its owner.
    expect(await read("me", bobs[3]!.id, "bob")).toMatchObject({
      kind: "memory",
      memory: { id: bobs[3]!.id, tenantId: "bob" },
    });
    // Their memory of a chat they did not assign, a memory under the wrong owner, a member who shares
    // nothing, a stranger and an unknown id are all the same: not found.
    const hidden = chatHistory("hidden", chat(1, 1), 3)[0]!;
    for (const [actor, id, owner] of [
      ["me", hidden.id, "bob"],
      ["me", bobs[3]!.id, null],
      ["me", bobs[3]!.id, "carol"],
      ["me", mine[2]!.id, "bob"],
      ["me", bobs[3]!.id, "erin"],
      ["mallory", bobs[3]!.id, "bob"],
      ["me", "no-such-memory", "bob"],
      ["me", "no-such-memory", null],
    ] as const)
      expect(await read(actor, id, owner)).toEqual({ kind: "not_found" });
    // A member that shares but could not be read just now is unavailable, not absent.
    search.ahead(async (tenantId) => {
      if (tenantId === "bob")
        await new Promise((resolve) => setTimeout(resolve, SLOW_MS));
    });
    expect(await read("me", bobs[3]!.id, "bob")).toEqual({
      kind: "tenant_unavailable",
    });
  } finally {
    await search.cleanup();
  }
});
