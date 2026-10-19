import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import { deleteAccount } from "@server/common/control-db/queries/account-deletion";
import { disposeDeletedGroups } from "@server/common/control-db/queries/group-deletion";
import { createGroupQueries } from "@server/common/control-db/queries/groups";
import { expect, test } from "bun:test";
import { entriesOf } from "../../../support/change-feed";
import { makeGroupProvisioning } from "../../../support/group-provisioning";
import { makeGroupsFixture } from "../../../support/groups-fixture";

// Space invite links (P3-21): a link is made by the owner or an admin, and anyone holding its token joins as a
// member through the join path an invite uses, until the link expires, is revoked or reaches its cap.
// The fixture's links last 10 ms and admit 2 people.

type Fixture = Awaited<ReturnType<typeof makeGroupsFixture>>;
/** What the helpers read of a fixture; its control database goes in on its own, as a handle. */
type Parts = r<Pick<Fixture, "users" | "signal" | "groups">>;

async function makeLink(fixture: Parts, groupId: string, actorIndex = 0) {
  const link = await fixture.groups.createInviteLink(
    fixture.users[actorIndex]!.userId,
    groupId,
    fixture.signal,
  );
  if (link.kind !== "created") throw new Error("Expected a link");
  return link;
}

/** A person opening a link; a link needs no address at all. */
function joinWith(
  fixture: Parts,
  userIndex: number,
  token: string,
  groups: Parts["groups"] = fixture.groups,
) {
  const user = fixture.users[userIndex]!;
  return groups.join(user.userId, { token }, fixture.signal);
}

async function listed(fixture: Parts, groupId: string, userIndex = 0) {
  const result = await fixture.groups.listInviteLinks(
    fixture.users[userIndex]!.userId,
    groupId,
    { limit: 50 },
  );
  if (result.kind !== "listed") throw new Error("Expected a list of links");
  return result.items;
}

const memberIds = async (control: ControlDb) =>
  (
    await control.db
      .selectFrom("group_members")
      .select("tenant_id")
      .orderBy("joined_at")
      .orderBy("tenant_id")
      .execute()
  ).map((row) => row.tenant_id);

test("a link is hashed at rest and admits a non-member as a member once, telling every member's feed", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    const [owner, joiner] = fixture.users;
    const link = await makeLink(fixture, group.groupId);
    expect(link).toMatchObject({ expiresAt: 1010, maxUses: 2 });
    const stored = await fixture.control.db
      .selectFrom("group_invite_links")
      .selectAll()
      .executeTakeFirstOrThrow();
    expect(stored.token_hash).toHaveLength(64);
    expect(stored.token_hash).not.toBe(link.token);
    expect(JSON.stringify(stored)).not.toContain(link.token);
    expect(stored).toMatchObject({
      id: link.linkId,
      group_id: group.groupId,
      created_by: owner!.userId,
      created_at: 1000,
      max_uses: 2,
      revoked_at: null,
    });

    expect(await joinWith(fixture, 1, link.token)).toEqual({
      kind: "joined",
      groupId: group.groupId,
      accessEpoch: 3,
    });
    const role = await fixture.control.db
      .selectFrom("group_members")
      .select("role")
      .where("tenant_id", "=", joiner!.userId)
      .executeTakeFirstOrThrow();
    expect(role.role).toBe("member");
    for (const user of [owner!, joiner!])
      expect(await entriesOf(fixture.control, user.userId)).toContainEqual({
        kind: "group_members",
        groupId: group.groupId,
      });
    expect(await listed(fixture, group.groupId)).toEqual([
      {
        linkId: link.linkId,
        createdAt: 1000,
        expiresAt: 1010,
        maxUses: 2,
        uses: 1,
      },
    ]);

    // Opening the link again spends nothing and moves nothing.
    expect(await joinWith(fixture, 1, link.token)).toEqual({
      kind: "existing",
      groupId: group.groupId,
      accessEpoch: 3,
    });
    expect((await listed(fixture, group.groupId))[0]!.uses).toBe(1);
    expect(
      (
        await fixture.control.db
          .selectFrom("groups")
          .select("access_epoch")
          .executeTakeFirstOrThrow()
      ).access_epoch,
    ).toBe(3);
    // A token that is no link and no invitation admits nobody.
    expect((await joinWith(fixture, 2, "x".repeat(43))).kind).toBe(
      "invalid_invitation",
    );
    expect(fixture.lines.some((line) => line.includes(link.token))).toBe(false);
  } finally {
    await fixture.cleanup();
  }
});

test("a link admits at most its cap whatever the person's address, and a new link admits the next person", async () => {
  const fixture = await makeGroupsFixture(4);
  try {
    const group = await fixture.createGroup();
    const link = await makeLink(fixture, group.groupId);
    expect((await joinWith(fixture, 1, link.token)).kind).toBe("joined");
    // An address that is not verified does not matter to a link.
    expect((await joinWith(fixture, 2, link.token)).kind).toBe("joined");
    expect(await listed(fixture, group.groupId)).toMatchObject([
      { linkId: link.linkId, uses: 2, maxUses: 2 },
    ]);
    expect((await joinWith(fixture, 3, link.token)).kind).toBe(
      "invalid_invitation",
    );
    expect(await memberIds(fixture.control)).toHaveLength(3);

    const next = await makeLink(fixture, group.groupId);
    expect(await joinWith(fixture, 3, next.token)).toEqual({
      kind: "joined",
      groupId: group.groupId,
      accessEpoch: 5,
    });
    // The newest link is listed first.
    expect((await listed(fixture, group.groupId)).map((l) => l.linkId)).toEqual(
      [next.linkId, link.linkId],
    );
  } finally {
    await fixture.cleanup();
  }
});

test("a link expires at the clock's boundary, for a member opening it too", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    const link = await makeLink(fixture, group.groupId);
    fixture.clock.advance(9);
    expect((await joinWith(fixture, 1, link.token)).kind).toBe("joined");
    fixture.clock.advance(1);
    expect(fixture.clock.now()).toBe(link.expiresAt);
    expect((await joinWith(fixture, 2, link.token)).kind).toBe(
      "invalid_invitation",
    );
    expect((await joinWith(fixture, 1, link.token)).kind).toBe(
      "invalid_invitation",
    );
    expect(await listed(fixture, group.groupId)).toEqual([]);
    expect(await memberIds(fixture.control)).toHaveLength(2);
  } finally {
    await fixture.cleanup();
  }
});

test("only the owner or an admin makes, lists and revokes links; revoking stops further joins and keeps those admitted", async () => {
  const fixture = await makeGroupsFixture(5);
  try {
    const group = await fixture.createGroup();
    const { groupId } = group;
    await fixture.join(groupId, 1);
    await fixture.join(groupId, 2, "admin");
    const [, member, admin, outsider] = fixture.users;
    const denied = { kind: "not_authorized" } as const;
    for (const user of [member!, outsider!]) {
      expect(
        await fixture.groups.createInviteLink(
          user.userId,
          groupId,
          fixture.signal,
        ),
      ).toEqual(denied);
      expect(
        await fixture.groups.listInviteLinks(user.userId, groupId, {
          limit: 50,
        }),
      ).toEqual(denied);
    }

    const link = await makeLink(fixture, groupId, 2);
    expect(
      await fixture.control.db
        .selectFrom("group_invite_links")
        .select("created_by")
        .executeTakeFirstOrThrow(),
    ).toEqual({ created_by: admin!.userId });
    expect(await joinWith(fixture, 3, link.token)).toMatchObject({
      kind: "joined",
    });
    for (const user of [member!, outsider!])
      expect(
        await fixture.groups.revokeInviteLink(
          user.userId,
          groupId,
          link.linkId,
          fixture.signal,
        ),
      ).toEqual(denied);
    // A group the actor is not in has no link of theirs to revoke.
    expect(
      await fixture.groups.revokeInviteLink(
        admin!.userId,
        "no-such-group",
        link.linkId,
        fixture.signal,
      ),
    ).toEqual(denied);

    const revoke = () =>
      fixture.groups.revokeInviteLink(
        admin!.userId,
        groupId,
        link.linkId,
        fixture.signal,
      );
    expect(await revoke()).toEqual({ kind: "revoked" });
    expect(await revoke()).toEqual({ kind: "existing" });
    expect(await listed(fixture, groupId)).toEqual([]);
    expect((await joinWith(fixture, 4, link.token)).kind).toBe(
      "invalid_invitation",
    );
    // The person it admitted stays, and opening the revoked link again does not admit them anew.
    expect(await memberIds(fixture.control)).toContain(outsider!.userId);
    expect((await joinWith(fixture, 3, link.token)).kind).toBe(
      "invalid_invitation",
    );

    // A group that cannot admit people (its entitlement ended) makes no link.
    await fixture.control.db
      .updateTable("entitlements")
      .set({ active: 0 })
      .execute();
    expect(
      await fixture.groups.createInviteLink(
        fixture.users[0]!.userId,
        groupId,
        fixture.signal,
      ),
    ).toEqual(denied);
  } finally {
    await fixture.cleanup();
  }
});

test("a member who left or was removed is not admitted again by the same link, and a new link admits them", async () => {
  const fixture = await makeGroupsFixture(3, 100, { ttlMs: 1000, maxUses: 5 });
  try {
    const group = await fixture.createGroup();
    const { groupId } = group;
    const [owner, person] = fixture.users;
    const link = await makeLink(fixture, groupId);
    expect((await joinWith(fixture, 1, link.token)).kind).toBe("joined");
    expect(
      (await fixture.groups.leave(person!.userId, groupId, fixture.signal))
        .kind,
    ).toBe("changed");
    expect((await joinWith(fixture, 1, link.token)).kind).toBe(
      "invalid_invitation",
    );
    expect(await memberIds(fixture.control)).toEqual([owner!.userId]);

    const second = await makeLink(fixture, groupId);
    expect((await joinWith(fixture, 1, second.token)).kind).toBe("joined");
    expect(
      (
        await fixture.groups.removeMember(
          owner!.userId,
          groupId,
          person!.userId,
          fixture.signal,
        )
      ).kind,
    ).toBe("changed");
    expect((await joinWith(fixture, 1, second.token)).kind).toBe(
      "invalid_invitation",
    );
    // The first link did not admit them again either, and a third does.
    expect((await joinWith(fixture, 1, link.token)).kind).toBe(
      "invalid_invitation",
    );
    const third = await makeLink(fixture, groupId);
    expect((await joinWith(fixture, 1, third.token)).kind).toBe("joined");
    expect(await memberIds(fixture.control)).toEqual([
      owner!.userId,
      person!.userId,
    ]);
  } finally {
    await fixture.cleanup();
  }
});

test("clients racing for a link's last uses admit exactly its cap", async () => {
  const fixture = await makeGroupsFixture(7);
  const second = await openControlDb({
    url: fixture.url,
    logger: fixture.logger,
  });
  try {
    const group = await fixture.createGroup();
    const peer = createGroupQueries(
      second,
      fixture.clock,
      {
        invitationTtlMs: 10,
        inviteLinkTtlMs: 10,
        inviteLinkMaxUses: 2,
        requiredSchemaVersion: 1,
      },
      makeGroupProvisioning(second, fixture.clock, fixture.logger).provisioning,
    );
    const link = await makeLink(fixture, group.groupId);
    const results = await Promise.all(
      [1, 2, 3, 4, 5, 6].map((index) =>
        joinWith(
          fixture,
          index,
          link.token,
          index % 2 === 0 ? peer : fixture.groups,
        ),
      ),
    );
    expect(results.filter((result) => result.kind === "joined")).toHaveLength(
      2,
    );
    expect(
      results.filter((result) => result.kind === "invalid_invitation"),
    ).toHaveLength(4);
    expect(await memberIds(fixture.control)).toHaveLength(3);
    expect((await listed(fixture, group.groupId))[0]!.uses).toBe(2);
    expect(
      (
        await fixture.control.db
          .selectFrom("groups")
          .select("access_epoch")
          .executeTakeFirstOrThrow()
      ).access_epoch,
    ).toBe(4);
  } finally {
    await second.close();
    await fixture.cleanup();
  }
});

const counts = async (control: ControlDb) => ({
  links: (
    await control.db
      .selectFrom("group_invite_links")
      .select(({ fn }) => fn.countAll<number>().as("count"))
      .executeTakeFirstOrThrow()
  ).count,
  joins: (
    await control.db
      .selectFrom("group_link_joins")
      .select(({ fn }) => fn.countAll<number>().as("count"))
      .executeTakeFirstOrThrow()
  ).count,
});

test("disposal removes a deleted group's links and the people they admitted in bounded batches", async () => {
  const fixture = await makeGroupsFixture(6, 100, { ttlMs: 1000, maxUses: 5 });
  try {
    const group = await fixture.createGroup();
    await fixture.join(group.groupId, 1, "admin");
    const first = await makeLink(fixture, group.groupId);
    const second = await makeLink(fixture, group.groupId, 1);
    for (const index of [2, 3]) await joinWith(fixture, index, first.token);
    for (const index of [4, 5]) await joinWith(fixture, index, second.token);
    expect(await counts(fixture.control)).toEqual({ links: 2, joins: 4 });
    expect(
      await fixture.groups.delete(
        fixture.users[0]!.userId,
        group.groupId,
        fixture.signal,
      ),
    ).toEqual({ kind: "deleted" });
    // A deleted group admits nobody more.
    expect((await joinWith(fixture, 1, first.token)).kind).toBe(
      "invalid_invitation",
    );

    let batches = 0;
    for (;;) {
      const before = await counts(fixture.control);
      const batch = await disposeDeletedGroups(
        fixture.control,
        { now: 5000, limit: 1 },
        fixture.signal,
      );
      if (batch === null) break;
      batches++;
      const after = await counts(fixture.control);
      expect(before.joins - after.joins).toBeLessThanOrEqual(1);
      expect(before.links - after.links).toBeLessThanOrEqual(1);
      // The group is stamped disposed only once no link or person a link admitted is left.
      if (batch.disposed) expect(after).toEqual({ links: 0, joins: 0 });
    }
    expect(batches).toBeGreaterThan(4);
    expect(await counts(fixture.control)).toEqual({ links: 0, joins: 0 });
  } finally {
    await fixture.cleanup();
  }
});

test("deleting an account removes the links its user made and the record that a link admitted them", async () => {
  const fixture = await makeGroupsFixture(4, 100, { ttlMs: 1000, maxUses: 5 });
  try {
    const group = await fixture.createGroup();
    await fixture.join(group.groupId, 1, "admin");
    const adminLink = await makeLink(fixture, group.groupId, 1);
    const ownerLink = await makeLink(fixture, group.groupId, 0);
    await joinWith(fixture, 2, adminLink.token);
    await joinWith(fixture, 3, ownerLink.token);
    expect(await counts(fixture.control)).toEqual({ links: 2, joins: 2 });
    const now = fixture.clock.now();

    // A person the owner's link admitted: only the record naming them goes.
    await deleteAccount(
      fixture.control,
      fixture.users[3]!.userId,
      now,
      fixture.signal,
    );
    expect(await counts(fixture.control)).toEqual({ links: 2, joins: 1 });
    // The admin's link goes with the admin, and so does the record of who it admitted.
    await deleteAccount(
      fixture.control,
      fixture.users[1]!.userId,
      now,
      fixture.signal,
    );
    expect(await counts(fixture.control)).toEqual({ links: 1, joins: 0 });
    expect(
      (
        await fixture.control.db
          .selectFrom("group_invite_links")
          .select("id")
          .executeTakeFirstOrThrow()
      ).id,
    ).toBe(ownerLink.linkId);
    expect((await joinWith(fixture, 2, adminLink.token)).kind).toBe(
      "invalid_invitation",
    );
  } finally {
    await fixture.cleanup();
  }
});

test("a link with a token the app made joins by that token, and the same token again answers the same link", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    const owner = fixture.users[0]!.userId;
    const token = "A".repeat(43);
    const make = () =>
      fixture.groups.createInviteLink(
        owner,
        group.groupId,
        fixture.signal,
        token,
      );
    const first = await make();
    if (first.kind !== "created") throw new Error(first.kind);
    expect(first.token).toBe(token);
    // A retried creation sends the token again: one link, the same answer.
    expect(await make()).toEqual(first);
    expect(
      await fixture.control.db
        .selectFrom("group_invite_links")
        .select("id")
        .execute(),
    ).toHaveLength(1);
    expect((await joinWith(fixture, 1, token)).kind).toBe("joined");
  } finally {
    await fixture.cleanup();
  }
});

test("a token the app named never attaches to a second Space's link and never re-opens a revoked link", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const first = await fixture.createGroup();
    const second = await fixture.createGroup(1);
    const token = "B".repeat(43);
    const made = await fixture.groups.createInviteLink(
      fixture.users[0]!.userId,
      first.groupId,
      fixture.signal,
      token,
    );
    if (made.kind !== "created") throw new Error(made.kind);
    // Another Space's owner sending the same token is refused, and the first Space's link is untouched.
    expect(
      await fixture.groups.createInviteLink(
        fixture.users[1]!.userId,
        second.groupId,
        fixture.signal,
        token,
      ),
    ).toEqual({ kind: "not_authorized" });
    const rows = await fixture.control.db
      .selectFrom("group_invite_links")
      .select(["id", "group_id"])
      .execute();
    expect(rows).toEqual([{ id: made.linkId, group_id: first.groupId }]);
    // Revoked, the token stays spent: naming it again makes no link, and it admits nobody.
    expect(
      (
        await fixture.groups.revokeInviteLink(
          fixture.users[0]!.userId,
          first.groupId,
          made.linkId,
          fixture.signal,
        )
      ).kind,
    ).toBe("revoked");
    expect(
      await fixture.groups.createInviteLink(
        fixture.users[0]!.userId,
        first.groupId,
        fixture.signal,
        token,
      ),
    ).toEqual({ kind: "not_authorized" });
    expect((await joinWith(fixture, 2, token)).kind).toBe("invalid_invitation");
  } finally {
    await fixture.cleanup();
  }
});
