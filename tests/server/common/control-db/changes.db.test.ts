import {
  changeStatements,
  sweepChanges,
} from "@server/common/control-db/queries/changes";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import {
  entriesOf,
  feedOf,
  headOf,
  makeFeedFixture,
} from "../../../support/change-feed";

// The device change feed (C120): coalescing by key, paging, and `reset` for a reader the feed cannot serve.

test("a burst of changes to one key leaves one entry at the newest position", async () => {
  const fixture = await makeFeedFixture(2, 1);
  try {
    const { control, group, signal } = fixture;
    const [owner, member] = fixture.userIds;
    // Creation, the owner's activation and the member's join: the join replaced the creation entry.
    expect(await entriesOf(control, owner!)).toEqual([
      { kind: "group_entitlement", groupId: group.groupId },
      { kind: "group_members", groupId: group.groupId },
    ]);
    const settled = await headOf(control, owner!);
    expect(settled).toBe(3);
    const [first, second] = fixture.chatKeys;
    await fixture.assignments.assignChat(owner!, group.groupId, first!, signal);
    await fixture.assignments.unassignChat(
      owner!,
      group.groupId,
      first!,
      signal,
    );
    await fixture.assignments.assignChat(
      owner!,
      group.groupId,
      second!,
      signal,
    );
    for (const userId of [owner!, member!]) {
      const page = await feedOf(control, userId, settled);
      expect(page).toEqual({
        kind: "changes",
        items: [{ kind: "group_chats", groupId: group.groupId }],
        cursor: String(await headOf(control, userId)),
        more: false,
      });
    }
    // Three writes took three positions; only the newest holds the entry.
    expect(await headOf(control, owner!)).toBe(settled + 3);
    const rows = await control.db
      .selectFrom("change_entries")
      .select(["kind", "seq"])
      .where("user_id", "=", owner!)
      .orderBy("seq")
      .execute();
    expect(rows).toEqual([
      { kind: "group_entitlement", seq: 2 },
      { kind: "group_members", seq: 3 },
      { kind: "group_chats", seq: 6 },
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("a reader pages its feed oldest first and is caught up at the head", async () => {
  const fixture = await makeFeedFixture(2, 1);
  try {
    const { control, group, signal } = fixture;
    const owner = fixture.userIds[0]!;
    await fixture.assignments.assignChat(
      owner,
      group.groupId,
      fixture.chatKeys[0]!,
      signal,
    );
    const seen: unknown[] = [];
    const cursors: string[] = [];
    let after = 0;
    for (let page = 0; page < 5; page++) {
      const read = await feedOf(control, owner, after, 1);
      if (read.kind !== "changes") throw new Error("Expected a page");
      expect(read.items.length).toBeLessThanOrEqual(1);
      seen.push(...read.items);
      cursors.push(read.cursor);
      after = Number(read.cursor);
      if (!read.more) break;
    }
    expect(seen).toEqual([
      { kind: "group_entitlement", groupId: group.groupId },
      { kind: "group_members", groupId: group.groupId },
      { kind: "group_chats", groupId: group.groupId },
    ]);
    expect(cursors).toEqual(["2", "3", "4"]);
    expect(await feedOf(control, owner, after)).toEqual({
      kind: "changes",
      items: [],
      cursor: "4",
      more: false,
    });
    // An existing assignment changes nothing, so it writes nothing.
    await fixture.assignments.assignChat(
      owner,
      group.groupId,
      fixture.chatKeys[0]!,
      signal,
    );
    expect(await headOf(control, owner)).toBe(4);
  } finally {
    await fixture.cleanup();
  }
});

test("a reader without a cursor, past the head, or behind the sweep gets reset at the head", async () => {
  const fixture = await makeFeedFixture(2, 1);
  try {
    const { control, clock, group, signal } = fixture;
    const [owner, member, outsider] = [...fixture.userIds, "no-feed-user"];
    expect(await feedOf(control, owner!, null)).toEqual({
      kind: "reset",
      cursor: "3",
    });
    expect(await feedOf(control, owner!, 4)).toEqual({
      kind: "reset",
      cursor: "3",
    });
    expect(await feedOf(control, outsider!, null)).toEqual({
      kind: "reset",
      cursor: "0",
    });
    expect(await feedOf(control, outsider!, 0)).toEqual({
      kind: "changes",
      items: [],
      cursor: "0",
      more: false,
    });
    clock.advance(1000);
    await fixture.assignments.assignChat(
      owner!,
      group.groupId,
      fixture.chatKeys[0]!,
      signal,
    );
    // The sweep removes entries older than its bound, oldest first, a batch at a time.
    expect(
      await sweepChanges(control, { before: 1500, limit: 1 }, signal),
    ).toBe(1);
    expect(
      await sweepChanges(control, { before: 1500, limit: 10 }, signal),
    ).toBe(2);
    expect(
      await sweepChanges(control, { before: 1500, limit: 10 }, signal),
    ).toBe(0);
    expect(
      await control.db
        .selectFrom("change_feeds")
        .select(["user_id", "head_seq", "swept_through"])
        .orderBy("user_id")
        .execute(),
    ).toEqual([
      { user_id: owner!, head_seq: 4, swept_through: 3 },
      { user_id: member!, head_seq: 2, swept_through: 1 },
    ]);
    expect(await feedOf(control, owner!, 2)).toEqual({
      kind: "reset",
      cursor: "4",
    });
    // A reader that saw everything the sweep removed reads on.
    expect(await feedOf(control, owner!, 3)).toEqual({
      kind: "changes",
      items: [{ kind: "group_chats", groupId: group.groupId }],
      cursor: "4",
      more: false,
    });
    expect(await feedOf(control, member!, 0)).toEqual({
      kind: "reset",
      cursor: "2",
    });
    expect(await feedOf(control, member!, 1)).toEqual({
      kind: "changes",
      items: [{ kind: "group_chats", groupId: group.groupId }],
      cursor: "2",
      more: false,
    });
    // A feed the sweep emptied keeps its head, so positions never repeat.
    expect(
      await sweepChanges(control, { before: 1_000_000, limit: 10 }, signal),
    ).toBe(2);
    clock.advance(1000);
    await fixture.assignments.unassignChat(
      owner!,
      group.groupId,
      fixture.chatKeys[0]!,
      signal,
    );
    expect(await feedOf(control, owner!, 4)).toEqual({
      kind: "changes",
      items: [{ kind: "group_chats", groupId: group.groupId }],
      cursor: "5",
      more: false,
    });
  } finally {
    await fixture.cleanup();
  }
});

test("one write takes a distinct position for each key a recipient gets, and none when its change did not happen", async () => {
  const fixture = await makeFeedFixture(1, 0);
  try {
    const { control } = fixture;
    const owner = fixture.userIds[0]!;
    const head = await headOf(control, owner);
    const recipients = sql`SELECT ${owner} AS user_id, 'group-b' AS subject_id
      UNION ALL SELECT ${owner}, 'group-a' UNION ALL SELECT ${owner}, 'group-a'`;
    await control.batch(
      changeStatements({
        kind: "group_members",
        recipients,
        when: sql<boolean>`0`,
        now: 5000,
      }),
    );
    expect(await headOf(control, owner)).toBe(head);
    await control.batch(
      changeStatements({
        kind: "group_members",
        recipients,
        when: sql<boolean>`1`,
        now: 5000,
      }),
    );
    expect(await headOf(control, owner)).toBe(head + 2);
    expect(await entriesOf(control, owner, head)).toEqual([
      { kind: "group_members", groupId: "group-a" },
      { kind: "group_members", groupId: "group-b" },
    ]);
  } finally {
    await fixture.cleanup();
  }
});
