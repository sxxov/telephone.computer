import { migrateControlDb } from "@server/common/control-db/migrate";
import {
  createMemoryPlaceQueries,
  placeKey,
} from "@server/common/control-db/queries/memory-places";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { makeControlDb } from "../../../support/control-db-fixture";
import {
  searchChatKey,
  seedActiveGroup,
  seedGroupOwners,
} from "../../../support/group-search-fixture";

// Where a memory is found, as its reader sees it (P3-20): the chat's network, the reader's own chat of the
// same conversation, and the first Space that shares it.
const signal = new AbortController().signal;
const chat = searchChatKey;
const CANONICAL = "9".repeat(64);
const MINE = chat(0, 0);

/**
 * "first" (oldest) and "second" workspaces. In "first": me assigns chat 0, bob chat 0, carol Selects All
 * (chats 0 and 1). In "second": me assigns chat 1 and bob his chat 0 again. Chat 0 of me, bob and carol, and a
 * second chat of mine, show one conversation; bob's chat 1 and carol's chat 1 are other conversations.
 */
async function seeded() {
  const fixture = await makeControlDb();
  await migrateControlDb(fixture.control.db);
  await seedActiveGroup(fixture.control, "first", "me", 1000);
  await seedGroupOwners(
    fixture.control,
    "first",
    [
      { tenantId: "me", assigned: [MINE], unassigned: [chat(0, 1)] },
      { tenantId: "bob", assigned: [chat(1, 0)], unassigned: [chat(1, 1)] },
      {
        tenantId: "carol",
        assigned: [chat(2, 0), chat(2, 1)],
        unassigned: [],
        selectAll: true,
      },
    ],
    1000,
  );
  await seedActiveGroup(fixture.control, "second", "me", 2000);
  await seedGroupOwners(
    fixture.control,
    "second",
    [
      { tenantId: "me", assigned: [chat(0, 1)], unassigned: [] },
      { tenantId: "bob", assigned: [chat(1, 0)], unassigned: [] },
    ],
    2000,
  );
  const run = (query: ReturnType<typeof sql>) =>
    fixture.control.withWriteRetry(() => fixture.control.run(query), signal);
  await run(
    sql`UPDATE chats SET canonical_chat_id = ${CANONICAL}
      WHERE chat_key IN (${MINE}, ${chat(1, 0)}, ${chat(2, 0)})`,
  );
  // A second chat of mine in the same conversation (another account): the lower key is the one named.
  await fixture.control.withWriteRetry(
    () =>
      fixture.control.run(
        fixture.control.db.insertInto("chats").values({
          id: "me-second-account",
          owner_tenant_id: "me",
          chat_key: chat(0, 9),
          network: "instagram",
          account_id: "second-account",
          realm_id: null,
          conversation_id: "other",
          canonical_chat_id: CANONICAL,
        }),
      ),
    signal,
  );
  return {
    ...fixture,
    run,
    places: createMemoryPlaceQueries(fixture.control),
  };
}

const at = (tenantId: string, chatKey: string) => ({ tenantId, chatKey });

test("a place names the chat's network, the reader's own chat of the conversation and the oldest Space sharing it", async () => {
  const fixture = await seeded();
  try {
    const pairs = [
      at("me", MINE),
      at("me", chat(0, 1)),
      at("bob", chat(1, 0)),
      at("bob", chat(1, 1)),
      at("carol", chat(2, 0)),
      at("carol", chat(2, 1)),
      at("bob", "f".repeat(64)),
    ];
    const places = await fixture.places.places("me", pairs);
    const of = (tenantId: string, chatKey: string) =>
      places.get(placeKey(at(tenantId, chatKey)));
    const first = { id: "first", name: "Synthetic search group" };
    // My own chat is its own; the Space is the one that shares it (my chat 1 only in "second").
    expect(of("me", MINE)).toEqual({
      network: "whatsapp",
      ownChatKey: MINE,
      space: first,
    });
    expect(of("me", chat(0, 1))).toEqual({
      network: "whatsapp",
      ownChatKey: chat(0, 1),
      space: { id: "second", name: "Synthetic search group" },
    });
    // Bob's chat 0 is shared by both Spaces: the oldest. It shows the conversation of my chats 0 and 9, and
    // the lower key is named.
    expect(of("bob", chat(1, 0))).toEqual({
      network: "whatsapp",
      ownChatKey: MINE,
      space: first,
    });
    // Nothing shares bob's chat 1, and I show no such conversation.
    expect(of("bob", chat(1, 1))).toEqual({
      network: "whatsapp",
      ownChatKey: null,
      space: null,
    });
    // Carol's Select All shares both her chats; only the first is a conversation I show.
    expect(of("carol", chat(2, 0))?.ownChatKey).toBe(MINE);
    expect(of("carol", chat(2, 1))).toEqual({
      network: "whatsapp",
      ownChatKey: null,
      space: first,
    });
    // A chat its owner never registered has no network, no conversation and no Space.
    expect(of("bob", "f".repeat(64))).toEqual({
      network: null,
      ownChatKey: null,
      space: null,
    });
    expect(places.size).toBe(pairs.length);
    expect(await fixture.places.places("me", [])).toEqual(new Map());
  } finally {
    await fixture.cleanup();
  }
});

test("a Space that is paused, deleted, unentitled or that the reader or the owner left does not share the chat", async () => {
  const fixture = await seeded();
  try {
    const place = async () =>
      (await fixture.places.places("me", [at("bob", chat(1, 0))])).get(
        placeKey(at("bob", chat(1, 0))),
      )!.space?.id ?? null;
    expect(await place()).toBe("first");
    await fixture.run(
      sql`UPDATE groups SET status = 'paused' WHERE id = 'first'`,
    );
    // The next oldest shares it.
    expect(await place()).toBe("second");
    await fixture.run(
      sql`UPDATE groups SET deleted_at = 5 WHERE id = 'second'`,
    );
    expect(await place()).toBeNull();
    await fixture.run(
      sql`UPDATE groups SET status = 'active', deleted_at = NULL`,
    );
    await fixture.run(
      sql`UPDATE entitlements SET active = 0 WHERE group_id = 'first'`,
    );
    expect(await place()).toBe("second");
    await fixture.run(
      sql`DELETE FROM group_members WHERE group_id = 'second' AND tenant_id = 'bob'`,
    );
    expect(await place()).toBeNull();
    await fixture.run(sql`UPDATE entitlements SET active = 1`);
    expect(await place()).toBe("first");
    // I left "first": it no longer shares anything with me; I am still in "second", where bob is not.
    await fixture.run(
      sql`DELETE FROM group_members WHERE group_id = 'first' AND tenant_id = 'me'`,
    );
    expect(await place()).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

test("members are named by the name they go by, trimmed; those with none, a deleted account or an unknown id are left out", async () => {
  const fixture = await makeControlDb();
  try {
    const { db } = fixture.control;
    const user = (id: string, name: string, deleted: number | null) =>
      sql`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt", deleted_at)
        VALUES (${id}, ${name}, ${`${id}@example.test`}, 1, '2026-10-01', '2026-10-01', ${deleted})`.execute(
        db,
      );
    await migrateControlDb(db);
    await user("aisha", "  Aisha Rahman ", null);
    await user("ben", "Ben", null);
    await user("blank", "   ", null);
    await user("gone", "", 5);
    await user("deleted", "Was Named", 5);
    await user("long", "x".repeat(300), null);
    const places = createMemoryPlaceQueries(fixture.control);
    const names = await places.names([
      "aisha",
      "ben",
      "blank",
      "gone",
      "deleted",
      "long",
      "nobody",
    ]);
    expect([...names.entries()].sort()).toEqual([
      ["aisha", "Aisha Rahman"],
      ["ben", "Ben"],
      ["long", "x".repeat(120)],
    ]);
    expect((await places.names([])).size).toBe(0);
  } finally {
    await fixture.cleanup();
  }
});
