import type { ControlDb } from "@server/common/control-db/client";
import { memoriesClearedStatements } from "@server/common/control-db/queries/changes";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { entriesOf, headsOf } from "../../../support/change-feed";
import { rewindChangeFeedMemories } from "../../../support/control-db-rewind";
import {
  seedActiveGroup,
  seedGroupOwners,
  searchChatKey,
  type SearchOwner,
} from "../../../support/group-search-fixture";
import { makeGroupsFixture } from "../../../support/groups-fixture";

// The entries a finished clear writes (P3-23, C120): the chat's owner is told which chat, and each member who
// reads its memories through a Space is told which Space, never the owner's chat.
const signal = new AbortController().signal;
const FIRST = searchChatKey(0, 0);
const SECOND = searchChatKey(0, 1);

const nothing = (tenantId: string): SearchOwner => ({
  tenantId,
  assigned: [],
  unassigned: [],
});

async function finished(
  control: ControlDb,
  tenantId: string,
  chatKey: string,
  now: number,
) {
  await control.withWriteRetry(
    () => control.batch(memoriesClearedStatements({ tenantId, chatKey, now })),
    signal,
  );
}

/** Each user's feed, oldest entry first. */
function feeds(control: ControlDb, users: readonly r<{ userId: string }>[]) {
  return Promise.all(users.map((user) => entriesOf(control, user.userId)));
}

test("a finished clear tells the owner of the chat and the members who read it through an active Space, and nobody else", async () => {
  const fixture = await makeGroupsFixture(11);
  try {
    const { control, users } = fixture;
    const [owner, one, two, three, four, five, six, seven, eight] = users.map(
      (user) => user.userId,
    );
    // Directly assigned: the owner (and the Space's other members) read the first chat.
    await seedActiveGroup(control, "s-direct", owner!, 1000);
    await seedGroupOwners(
      control,
      "s-direct",
      [
        { tenantId: owner!, assigned: [FIRST], unassigned: [SECOND] },
        nothing(one!),
        nothing(two!),
      ],
      1000,
    );
    // Select All covers every chat the owner registered; a member is in both Spaces.
    await seedActiveGroup(control, "s-all", three!, 1000);
    await seedGroupOwners(
      control,
      "s-all",
      [
        {
          tenantId: owner!,
          assigned: [],
          unassigned: [FIRST],
          selectAll: true,
        },
        nothing(one!),
      ],
      1000,
    );
    // The owner assigned the first chat to Spaces where nobody can read it now.
    const closed = [
      [
        "s-paused",
        four!,
        (group: string) =>
          sql`UPDATE groups SET status = 'paused' WHERE id = ${group}`,
      ],
      [
        "s-deleted",
        five!,
        (group: string) =>
          sql`UPDATE groups SET deleted_at = 1000 WHERE id = ${group}`,
      ],
      [
        "s-lapsed",
        six!,
        (group: string) =>
          sql`UPDATE entitlements SET active = 0 WHERE group_id = ${group}`,
      ],
    ] as const;
    for (const [group, actor, close] of closed) {
      await seedActiveGroup(control, group, actor, 1000);
      await seedGroupOwners(
        control,
        group,
        [{ tenantId: owner!, assigned: [FIRST], unassigned: [] }],
        1000,
      );
      await control.run(close(group));
    }
    // Another member's chat is shared there, not the owner's; and a Space the owner left shares nothing.
    await seedActiveGroup(control, "s-theirs", seven!, 1000);
    await seedGroupOwners(
      control,
      "s-theirs",
      [
        { tenantId: seven!, assigned: [searchChatKey(7, 0)], unassigned: [] },
        nothing(owner!),
      ],
      1000,
    );
    await seedActiveGroup(control, "s-left", eight!, 1000);
    await seedGroupOwners(
      control,
      "s-left",
      [{ tenantId: owner!, assigned: [FIRST], unassigned: [] }],
      1000,
    );
    await control.run(
      sql`DELETE FROM group_members WHERE group_id = 's-left' AND tenant_id = ${owner!}`,
    );

    await finished(control, owner!, FIRST, 2000);
    const chat = (chatKey: string) => ({ kind: "chat_memories", chatKey });
    const space = (groupId: string) => ({ kind: "group_memories", groupId });
    // Users 9 and 10 are in no Space at all.
    expect(await feeds(control, users)).toEqual([
      [chat(FIRST)],
      [space("s-all"), space("s-direct")],
      [space("s-direct")],
      [space("s-all")],
      [],
      [],
      [],
      [],
      [],
      [],
      [],
    ]);

    // The second chat is read only through Select All, so only that Space's members hear of it; a
    // repeat replaces the entry for the same key, so the feeds do not grow.
    const before = await headsOf(
      control,
      users.map((user) => user.userId),
    );
    await finished(control, owner!, SECOND, 3000);
    await finished(control, owner!, FIRST, 4000);
    const after = await headsOf(
      control,
      users.map((user) => user.userId),
    );
    expect(after.map((head, index) => head - before[index]!)).toEqual([
      // The owner: one chat entry each time; the members: one per Space that shares the chat.
      2,
      3, 1, 2, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect((await feeds(control, users)).map((feed) => feed.length)).toEqual([
      2, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(await entriesOf(control, owner!)).toEqual([
      chat(SECOND),
      chat(FIRST),
    ]);
  } finally {
    await fixture.cleanup();
  }
}, 60_000);

test("a Space of 60 members is told in the same four statements as a Space of two", async () => {
  const fixture = await makeGroupsFixture(61);
  try {
    const { control, users } = fixture;
    const [owner, ...members] = users.map((user) => user.userId);
    await seedActiveGroup(control, "s-big", owner!, 1000);
    await seedGroupOwners(
      control,
      "s-big",
      [
        { tenantId: owner!, assigned: [FIRST], unassigned: [] },
        ...members.map(nothing),
      ],
      1000,
    );
    const statements = memoriesClearedStatements({
      tenantId: owner!,
      chatKey: FIRST,
      now: 2000,
    });
    expect(statements).toHaveLength(4);
    await control.withWriteRetry(() => control.batch(statements), signal);
    expect(await entriesOf(control, owner!)).toEqual([
      { kind: "chat_memories", chatKey: FIRST },
    ]);
    const told = await Promise.all(
      members.map((member) => entriesOf(control, member)),
    );
    expect(told).toEqual(
      members.map(() => [{ kind: "group_memories", groupId: "s-big" }]),
    );
  } finally {
    await fixture.cleanup();
  }
}, 60_000);

test("migration 0027 keeps the entries a feed has, in order and under their keys, and then takes the new kinds", async () => {
  const fixture = await makeGroupsFixture(2);
  try {
    const { control, users } = fixture;
    const [user] = users.map((one) => one.userId);
    // The table as 0026 left it, which refuses the new kinds, holding two entries.
    await rewindChangeFeedMemories(control.db);
    await expect(
      control.run(
        sql`INSERT INTO change_entries (user_id, kind, subject_id, seq, created_at)
          VALUES (${user!}, 'chat_memories', ${FIRST}, 1, 10)`,
      ),
    ).rejects.toThrow();
    await control.run(
      sql`INSERT INTO change_feeds (user_id, head_seq) VALUES (${user!}, 2)`,
    );
    await control.run(
      sql`INSERT INTO change_entries (user_id, kind, subject_id, seq, created_at)
        VALUES (${user!}, 'group_chats', 'g-1', 1, 10), (${user!}, 'device_revoked', 'd-1', 2, 20)`,
    );
    expect(await migrateControlDb(control.db)).toBe(1);
    expect(await entriesOf(control, user!)).toEqual([
      { kind: "group_chats", groupId: "g-1" },
      { kind: "device_revoked", deviceId: "d-1" },
    ]);
    // The key is still unique and positions continue after the old head.
    await finished(control, user!, FIRST, 3000);
    await finished(control, user!, FIRST, 4000);
    expect(await entriesOf(control, user!)).toEqual([
      { kind: "group_chats", groupId: "g-1" },
      { kind: "device_revoked", deviceId: "d-1" },
      { kind: "chat_memories", chatKey: FIRST },
    ]);
    expect(await headsOf(control, [user!])).toEqual([4]);
  } finally {
    await fixture.cleanup();
  }
});
