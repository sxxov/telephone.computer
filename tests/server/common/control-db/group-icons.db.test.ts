import {
  GROUP_ICON_COLORS,
  GROUP_ICON_GLYPHS,
  type GroupIcon,
} from "@common/contracts/http/group-icons";
import type { ControlDb } from "@server/common/control-db/client";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { entriesOf, headOf } from "../../../support/change-feed";
import { makeGroupsFixture } from "../../../support/groups-fixture";

// A Space's icon (P3-21): a preset glyph and colour the owner sets, every member reads, nobody else can.

type Fixture = Awaited<ReturnType<typeof makeGroupsFixture>>;
type Parts = r<Pick<Fixture, "users" | "groups">>;

async function iconIn(fixture: Parts, userIndex: number, groupId: string) {
  const page = await fixture.groups.list(fixture.users[userIndex]!.userId, {
    limit: 50,
  });
  return page.items.find((item) => item.groupId === groupId)?.icon;
}

const accessEpoch = async (control: ControlDb) =>
  (
    await control.db
      .selectFrom("groups")
      .select("access_epoch")
      .executeTakeFirstOrThrow()
  ).access_epoch;

test("the owner sets, changes and removes the icon; members read it, an outsider does not, and the epoch stays", async () => {
  const fixture = await makeGroupsFixture(4);
  try {
    const group = await fixture.createGroup();
    const { groupId } = group;
    await fixture.join(groupId, 1);
    await fixture.join(groupId, 2, "admin");
    const set = (userIndex: number, icon: r<GroupIcon> | null) =>
      fixture.groups.setIcon(
        fixture.users[userIndex]!.userId,
        groupId,
        { icon },
        fixture.signal,
      );
    const [owner, member] = fixture.users;
    expect(await iconIn(fixture, 0, groupId)).toBeNull();

    // Only the owner: not a member, an admin, or someone outside the group.
    for (const index of [1, 2, 3])
      expect(await set(index, { glyph: "heart", color: "teal" })).toEqual({
        kind: "not_authorized",
      });
    expect(await iconIn(fixture, 0, groupId)).toBeNull();

    const epoch = await accessEpoch(fixture.control);
    const head = await headOf(fixture.control, member!.userId);
    expect(await set(0, { glyph: "heart", color: "teal" })).toEqual({
      kind: "changed",
    });
    expect(await iconIn(fixture, 1, groupId)).toEqual({
      glyph: "heart",
      color: "teal",
    });
    expect(await iconIn(fixture, 0, groupId)).toEqual({
      glyph: "heart",
      color: "teal",
    });
    // Someone outside the Space does not see the group, or its icon.
    expect(
      (await fixture.groups.list(fixture.users[3]!.userId, { limit: 50 }))
        .items,
    ).toEqual([]);
    expect(await accessEpoch(fixture.control)).toBe(epoch);
    // Every member's feed hears it; the owner's own devices too.
    expect(await headOf(fixture.control, member!.userId)).toBeGreaterThan(head);
    for (const user of [owner!, member!])
      expect(await entriesOf(fixture.control, user.userId)).toContainEqual({
        kind: "group_members",
        groupId,
      });

    // The same icon again changes nothing and writes no feed entry.
    const settled = await headOf(fixture.control, member!.userId);
    expect(await set(0, { glyph: "heart", color: "teal" })).toEqual({
      kind: "existing",
    });
    expect(await headOf(fixture.control, member!.userId)).toBe(settled);

    expect(await set(0, { glyph: "star", color: "blue" })).toEqual({
      kind: "changed",
    });
    expect(await iconIn(fixture, 2, groupId)).toEqual({
      glyph: "star",
      color: "blue",
    });
    expect(await set(0, null)).toEqual({ kind: "changed" });
    expect(await iconIn(fixture, 1, groupId)).toBeNull();
    expect(await set(0, null)).toEqual({ kind: "existing" });
    expect(await accessEpoch(fixture.control)).toBe(epoch);
  } finally {
    await fixture.cleanup();
  }
});

test("every glyph and colour of the contract is stored and read back, and the table rejects a colour without a glyph", async () => {
  const fixture = await makeGroupsFixture(1);
  try {
    const group = await fixture.createGroup();
    const pairs = [
      ...GROUP_ICON_GLYPHS.map((glyph) => ({
        glyph,
        color: GROUP_ICON_COLORS[0],
      })),
      ...GROUP_ICON_COLORS.map((color) => ({
        glyph: GROUP_ICON_GLYPHS[0],
        color,
      })),
    ];
    for (const icon of pairs) {
      await fixture.groups.setIcon(
        fixture.users[0]!.userId,
        group.groupId,
        { icon },
        fixture.signal,
      );
      expect(await iconIn(fixture, 0, group.groupId)).toEqual(icon);
    }
    await fixture.groups.setIcon(
      fixture.users[0]!.userId,
      group.groupId,
      { icon: null },
      fixture.signal,
    );
    await expect(
      sql`UPDATE groups SET icon_color = 'teal' WHERE id = ${group.groupId}`.execute(
        fixture.control.db,
      ),
    ).rejects.toThrow();
    expect(await iconIn(fixture, 0, group.groupId)).toBeNull();
  } finally {
    await fixture.cleanup();
  }
});

test("a deleted group has no icon to set", async () => {
  const fixture = await makeGroupsFixture(1);
  try {
    const group = await fixture.createGroup();
    await fixture.groups.delete(
      fixture.users[0]!.userId,
      group.groupId,
      fixture.signal,
    );
    expect(
      await fixture.groups.setIcon(
        fixture.users[0]!.userId,
        group.groupId,
        { icon: { glyph: "home", color: "green" } },
        fixture.signal,
      ),
    ).toEqual({ kind: "not_authorized" });
  } finally {
    await fixture.cleanup();
  }
});
