import { CompleteSuggestion } from "@common/contracts/http/internal/suggestion";
import { CHAT_KEY_DOMAIN } from "@common/contracts/primitives";
import type { ControlDb } from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { canonicalChatId } from "@server/common/control-db/queries/chats";
import {
  advanceChatProgress,
  flagReplyableTargets,
  listReplyableTargets,
} from "@server/common/control-db/queries/replyable-targets";
import {
  cacheSuggestion,
  readSuggestion,
  sweepInvalidatedMemories,
} from "@server/common/control-db/queries/suggestion-cache";
import { invalidateCachedMemories } from "@server/common/control-db/queries/tenant-outbox";
import { STRUCTURED_TASKS } from "@server/common/llm/tasks";
import { digest } from "@server/common/platform/digest";
import { uuidv7 } from "@server/common/platform/ids";
import { targetKey } from "@server/common/suggest/target-key";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { makeControlDb } from "../../../support/control-db-fixture";
import { seedActiveGroup } from "../../../support/group-search-fixture";

const GROUP = "suggest-group";
const OWNER = "owner-a";
const MEMBER = "member-b";
const GROUP_JID = "120363000000000001@g.us";
const REVISIONS = { modelRev: "gpt-6-luna", promptRev: "prompt-1" };
const COVERAGE = {
  owners: 2,
  ownersSearched: 2,
  timedOut: 0,
  truncated: false,
};
const never = new AbortController().signal;

function chatKey(accountId: string, conversationId: string) {
  return digest(CHAT_KEY_DOMAIN, ["whatsapp", accountId, null, conversationId]);
}
// The same WhatsApp group chat on the owner's and the member's own accounts.
const OWNER_CHAT = chatKey("60111111111", GROUP_JID);
const MEMBER_CHAT = chatKey("60122222222", GROUP_JID);
const CANONICAL = canonicalChatId({
  chatKey: OWNER_CHAT,
  network: "whatsapp",
  realmId: null,
  conversationId: GROUP_JID,
});
const TARGET = targetKey({
  network: "whatsapp",
  canonicalChatId: CANONICAL,
  sourceMessageId: "message-1",
});

/** The owner's and the member's registrations of the group chat; the owner assigned it. */
async function seeded() {
  const fixture = await makeControlDb();
  const control = fixture.control;
  await migrateControlDb(control.db);
  await seedActiveGroup(control, GROUP, OWNER, 1000);
  const rows = [
    { owner: OWNER, key: OWNER_CHAT, account: "60111111111" },
    { owner: MEMBER, key: MEMBER_CHAT, account: "60122222222" },
  ];
  await control.batch([
    sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at)
      VALUES (${GROUP}, ${MEMBER}, 'member', 1000)`,
    control.db.insertInto("chats").values(
      rows.map((row) => ({
        id: `${row.owner}-chat`,
        owner_tenant_id: row.owner,
        chat_key: row.key,
        network: "whatsapp" as const,
        account_id: row.account,
        realm_id: null,
        conversation_id: GROUP_JID,
        canonical_chat_id: canonicalChatId({
          chatKey: row.key,
          network: "whatsapp",
          realmId: null,
          conversationId: GROUP_JID,
        }),
      })),
    ),
    sql`INSERT INTO group_assignments (id, group_id, owner_tenant_id, mode, chat_key, created_at)
      VALUES ('assignment-a', ${GROUP}, ${OWNER}, 'chat', ${OWNER_CHAT}, 1000)`,
    ...flagReplyableTargets(control, [
      {
        targetKey: TARGET,
        network: "whatsapp",
        canonicalChatId: CANONICAL,
        sourceMessageId: "message-1",
        sentAt: 2000,
        classifiedAt: 3000,
      },
    ]),
    advanceChatProgress(control, {
      tenantId: OWNER,
      chatKey: OWNER_CHAT,
      throughSeq: 50,
      throughAt: 5000,
      now: 5000,
    }),
  ]);
  return fixture;
}

type Write = Partial<Parameters<typeof cacheSuggestion>[1]>;

/** Writes the target's options as a commit's control batch would. */
async function cache(control: ControlDb, write: r<Write> = {}) {
  await control.batch(
    cacheSuggestion(control, {
      id: uuidv7(),
      groupId: GROUP,
      targetKey: TARGET,
      ...REVISIONS,
      accessEpoch: 0,
      options: JSON.stringify([
        { text: "Yes, 8 pm" },
        { text: "Not sure yet" },
      ]),
      coverage: JSON.stringify(COVERAGE),
      createdAt: 6000,
      generation: uuidv7(),
      dependencies: [
        { ownerTenantId: OWNER, chatKey: OWNER_CHAT, memoryId: "memory-1" },
      ],
      ...write,
    }),
  );
}

function read(
  control: ControlDb,
  input: r<Partial<Parameters<typeof readSuggestion>[1]>> = {},
) {
  return readSuggestion(control, {
    groupId: GROUP,
    actor: OWNER,
    targetKey: TARGET,
    chatKey: OWNER_CHAT,
    ...REVISIONS,
    ...input,
  });
}

async function bumpEpoch(control: ControlDb) {
  await control.run(sql`UPDATE groups SET access_epoch = access_epoch + 1`);
}

test("the newer job's generation wins over an older one finishing later", async () => {
  const fixture = await seeded();
  try {
    const older = uuidv7();
    const newer = uuidv7();
    await cache(fixture.control, {
      generation: newer,
      options: JSON.stringify([{ text: "newer" }]),
    });
    await cache(fixture.control, {
      generation: older,
      options: JSON.stringify([{ text: "older" }]),
      dependencies: [
        { ownerTenantId: OWNER, chatKey: OWNER_CHAT, memoryId: "memory-old" },
      ],
    });
    expect(await read(fixture.control)).toMatchObject({
      kind: "ready",
      options: JSON.stringify([{ text: "newer" }]),
    });
    // The newer generation's dependencies stay too.
    expect(
      await fixture.control.db
        .selectFrom("suggestion_dependencies")
        .select("memory_id")
        .execute(),
    ).toEqual([{ memory_id: "memory-1" }]);
    const later = uuidv7();
    await cache(fixture.control, {
      generation: later,
      options: JSON.stringify([{ text: "latest" }]),
    });
    expect(await read(fixture.control)).toMatchObject({
      options: JSON.stringify([{ text: "latest" }]),
    });
  } finally {
    await fixture.cleanup();
  }
});

test("a commit whose search epoch is stale, or whose dependency was invalidated after the search, writes no cache row", async () => {
  const fixture = await seeded();
  try {
    await bumpEpoch(fixture.control);
    await cache(fixture.control, { accessEpoch: 0 });
    expect(
      await fixture.control.db
        .selectFrom("suggestion_cache")
        .selectAll()
        .execute(),
    ).toEqual([]);
    await fixture.control.batch(
      invalidateCachedMemories(fixture.control, OWNER, ["memory-1"], 7000),
    );
    await cache(fixture.control, { accessEpoch: 1 });
    expect(
      await fixture.control.db
        .selectFrom("suggestion_cache")
        .selectAll()
        .execute(),
    ).toEqual([]);
    // Another owner's memory with the same id is not the invalidated one.
    await cache(fixture.control, {
      accessEpoch: 1,
      dependencies: [
        { ownerTenantId: MEMBER, chatKey: MEMBER_CHAT, memoryId: "memory-1" },
      ],
    });
    expect(await read(fixture.control)).toMatchObject({ kind: "ready" });
  } finally {
    await fixture.cleanup();
  }
});

test("a read with an old epoch is stale, and a model or prompt revision change is a miss", async () => {
  const fixture = await seeded();
  try {
    await cache(fixture.control);
    expect(await read(fixture.control)).toEqual({
      kind: "ready",
      options: JSON.stringify([
        { text: "Yes, 8 pm" },
        { text: "Not sure yet" },
      ]),
      coverage: JSON.stringify(COVERAGE),
      createdAt: 6000,
      sources: {
        total: 1,
        memories: [{ ownerId: OWNER, memoryId: "memory-1" }],
      },
    });
    const miss = {
      kind: "miss" as const,
      accessEpoch: 0,
      sourceMessageId: "message-1",
      registered: true,
    };
    expect(await read(fixture.control, { promptRev: "prompt-2" })).toEqual(
      miss,
    );
    expect(await read(fixture.control, { modelRev: "gpt-7" })).toEqual(miss);
    await bumpEpoch(fixture.control);
    expect(await read(fixture.control)).toEqual({ ...miss, accessEpoch: 1 });
  } finally {
    await fixture.cleanup();
  }
});

test("two members of the same WhatsApp group chat, on different accounts, read the same row and the same options", async () => {
  const fixture = await seeded();
  try {
    expect(MEMBER_CHAT).not.toBe(OWNER_CHAT);
    await cache(fixture.control);
    const owner = await read(fixture.control);
    const member = await read(fixture.control, {
      actor: MEMBER,
      chatKey: MEMBER_CHAT,
    });
    expect(owner.kind).toBe("ready");
    expect(member).toEqual(owner);
    expect(
      await fixture.control.db
        .selectFrom("suggestion_cache")
        .select("id")
        .execute(),
    ).toHaveLength(1);
    // The member lists the target from its own chat too, with the owner's watermark.
    const page = {
      chatKey: MEMBER_CHAT,
      from: new Date(0).toISOString(),
      to: new Date(10_000).toISOString(),
      limit: 10,
    };
    expect(
      await listReplyableTargets(fixture.control, {
        actor: MEMBER,
        groupId: GROUP,
        page,
      }),
    ).toMatchObject({
      kind: "replyable",
      items: [{ targetKey: TARGET, sourceMessageId: "message-1" }],
      watermark: { processedThroughAt: new Date(5000).toISOString() },
    });
    // A direct chat stays per account: its canonical id is its own chat key.
    const direct = chatKey("60111111111", "60122222222@s.whatsapp.net");
    expect(
      canonicalChatId({
        chatKey: direct,
        network: "whatsapp",
        realmId: null,
        conversationId: "60122222222@s.whatsapp.net",
      }),
    ).toBe(direct);
  } finally {
    await fixture.cleanup();
  }
});

test("a two-option result is stored without padding, and a zero-option result fails as invalid_output", async () => {
  const fixture = await seeded();
  try {
    const two = [{ text: "Yes, 8 pm" }, { text: "Not sure yet" }];
    await cache(fixture.control, { options: JSON.stringify(two) });
    const ready = await read(fixture.control);
    if (ready.kind !== "ready") throw new Error("Expected a hit");
    expect(JSON.parse(ready.options)).toEqual(two);
    // Zero valid options parse as no output, which the gateway answers as invalid_output,
    // and no completion can carry them.
    const parse = STRUCTURED_TASKS.generate_suggestion.parse;
    expect(parse("", { options: [{ text: "  " }] })).toBeUndefined();
    const body = {
      leaseGeneration: 1,
      ...REVISIONS,
      accessEpoch: 0,
      coverage: COVERAGE,
      dependencies: [],
      usage: [],
    };
    expect(
      CompleteSuggestion({ ...body, options: [], shortfall: 3 }),
    ).toBeInstanceOf(type.errors);
    expect(
      CompleteSuggestion({ ...body, options: two, shortfall: 1 }),
    ).not.toBeInstanceOf(type.errors);
  } finally {
    await fixture.cleanup();
  }
});

test("an unflagged message is not replyable once the watermark passed it and no history window waits, else not processed", async () => {
  const fixture = await seeded();
  try {
    const other = targetKey({
      network: "whatsapp",
      canonicalChatId: CANONICAL,
      sourceMessageId: "message-2",
    });
    const ask = (input: r<Partial<Parameters<typeof readSuggestion>[1]>>) =>
      read(fixture.control, { targetKey: other, ...input });
    expect(await ask({ sentAt: 4000 })).toEqual({ kind: "not_replyable" });
    expect(await ask({ sentAt: 6000 })).toEqual({ kind: "not_processed" });
    expect(await ask({})).toEqual({ kind: "not_processed" });
    // The member reads through the owner's watermark.
    expect(
      await ask({ actor: MEMBER, chatKey: MEMBER_CHAT, sentAt: 4000 }),
    ).toEqual({
      kind: "not_replyable",
    });
    // A history run of the chat still has windows 10..19 and 20..29 waiting.
    await fixture.control.batch([
      sql`INSERT INTO history_runs (id, tenant_id, chat_key, state, windows_total,
          windows_committed, created_at, updated_at)
        VALUES ('run-1', ${OWNER}, ${OWNER_CHAT}, 'active', 2, 0, 1, 1)`,
      sql`INSERT INTO history_run_windows (history_run_id, window_index, from_seq,
          through_seq, message_count, digest)
        VALUES ('run-1', 0, 10, 19, 10, ${"a".repeat(64)}),
          ('run-1', 1, 20, 29, 10, ${"b".repeat(64)})`,
    ]);
    expect(await ask({ sentAt: 4000 })).toEqual({ kind: "not_processed" });
    expect(await ask({ sentAt: 4000, sequence: 25 })).toEqual({
      kind: "not_processed",
    });
    // The owner's sequence 40 lies in no waiting window.
    expect(await ask({ sentAt: 4000, sequence: 40 })).toEqual({
      kind: "not_replyable",
    });
    // Another member's sequence says nothing about the owner's windows.
    expect(
      await ask({
        actor: MEMBER,
        chatKey: MEMBER_CHAT,
        sentAt: 4000,
        sequence: 40,
      }),
    ).toEqual({ kind: "not_processed" });
    await fixture.control.run(
      sql`UPDATE history_run_windows SET state = 'committed'`,
    );
    expect(await ask({ sentAt: 4000 })).toEqual({ kind: "not_replyable" });
  } finally {
    await fixture.cleanup();
  }
});

test("membership and the target chat's assignment authorize a read", async () => {
  const fixture = await seeded();
  try {
    await cache(fixture.control);
    expect(await read(fixture.control, { actor: "stranger" })).toEqual({
      kind: "not_authorized",
    });
    // A target of another chat is not read through this one.
    expect(
      await read(fixture.control, {
        chatKey: OWNER_CHAT,
        targetKey: targetKey({
          network: "whatsapp",
          canonicalChatId: "c".repeat(64),
          sourceMessageId: "message-1",
        }),
      }),
    ).toMatchObject({ kind: "not_processed" });
    await fixture.control.run(
      sql`INSERT INTO replyable_targets (target_key, network, canonical_chat_id,
          source_message_id, sent_at, classified_at)
        VALUES (${"d".repeat(64)}, 'whatsapp', ${"c".repeat(64)}, 'message-9', 1, 1)`,
    );
    expect(await read(fixture.control, { targetKey: "d".repeat(64) })).toEqual({
      kind: "not_authorized",
    });
    // An unregistered display chat, and an unassigned chat, authorize nothing.
    expect(await read(fixture.control, { chatKey: "e".repeat(64) })).toEqual({
      kind: "not_authorized",
    });
    await fixture.control.run(sql`DELETE FROM group_assignments`);
    expect(await read(fixture.control)).toEqual({ kind: "not_authorized" });
  } finally {
    await fixture.cleanup();
  }
});

test("invalidation markers are swept only past their retention", async () => {
  const fixture = await seeded();
  try {
    await fixture.control.batch(
      invalidateCachedMemories(
        fixture.control,
        OWNER,
        ["memory-1", "memory-2"],
        1000,
      ),
    );
    await fixture.control.batch(
      invalidateCachedMemories(fixture.control, OWNER, ["memory-3"], 9000),
    );
    expect(
      await sweepInvalidatedMemories(
        fixture.control,
        { before: 5000, limit: 1 },
        never,
      ),
    ).toBe(1);
    expect(
      await sweepInvalidatedMemories(
        fixture.control,
        { before: 5000, limit: 10 },
        never,
      ),
    ).toBe(1);
    expect(
      await fixture.control.db
        .selectFrom("invalidated_memories")
        .select("memory_id")
        .execute(),
    ).toEqual([{ memory_id: "memory-3" }]);
  } finally {
    await fixture.cleanup();
  }
});

test("a ready read names how many memories the options were generated from and the first few, sorted", async () => {
  const fixture = await seeded();
  try {
    const many = Array.from({ length: 7 }, (_, index) => ({
      ownerTenantId: OWNER,
      chatKey: OWNER_CHAT,
      memoryId: `memory-${String(7 - index)}`,
    }));
    await cache(fixture.control, { dependencies: many });
    const ready = await read(fixture.control);
    if (ready.kind !== "ready") throw new Error("Expected ready");
    // All seven are counted; the first SUGGESTION_SOURCES_SHOWN by owner and id are named.
    expect(ready.sources.total).toBe(7);
    expect(ready.sources.memories.map((memory) => memory.memoryId)).toEqual([
      "memory-1",
      "memory-2",
      "memory-3",
      "memory-4",
      "memory-5",
    ]);
    expect(
      ready.sources.memories.every((memory) => memory.ownerId === OWNER),
    ).toBe(true);
    // Options generated from no memory say so.
    await cache(fixture.control, { generation: uuidv7(), dependencies: [] });
    const none = await read(fixture.control);
    expect(none).toMatchObject({
      kind: "ready",
      sources: { total: 0, memories: [] },
    });
  } finally {
    await fixture.cleanup();
  }
});
