import { expect, test } from "bun:test";
import {
  makeGroupsFixture,
  seedGroupCache,
} from "../../../support/groups-fixture";

test("owners manage admins while admins manage ordinary members without removing the owner", async () => {
  const fixture = await makeGroupsFixture(5);
  try {
    const group = await fixture.createGroup();
    const [owner, admin, member, outsider, otherAdmin] = fixture.users;
    await fixture.join(group.groupId, 1, "admin");
    await fixture.join(group.groupId, 2);
    await fixture.join(group.groupId, 4, "admin");
    expect(
      (
        await fixture.groups.invite(
          member!.userId,
          group.groupId,
          { emails: [outsider!.email], role: "member" },
          fixture.signal,
        )
      ).kind,
    ).toBe("not_authorized");
    expect(
      (
        await fixture.groups.invite(
          admin!.userId,
          group.groupId,
          { emails: [outsider!.email], role: "admin" },
          fixture.signal,
        )
      ).kind,
    ).toBe("not_authorized");
    expect(
      (
        await fixture.groups.removeMember(
          admin!.userId,
          group.groupId,
          owner!.userId,
          fixture.signal,
        )
      ).kind,
    ).toBe("not_authorized");
    expect(
      (
        await fixture.groups.removeMember(
          admin!.userId,
          group.groupId,
          otherAdmin!.userId,
          fixture.signal,
        )
      ).kind,
    ).toBe("not_authorized");
    expect(
      (
        await fixture.groups.setRole(
          admin!.userId,
          group.groupId,
          { memberTenantId: member!.userId, role: "admin" },
          fixture.signal,
        )
      ).kind,
    ).toBe("not_authorized");
    expect(
      (await fixture.groups.leave(owner!.userId, group.groupId, fixture.signal))
        .kind,
    ).toBe("not_authorized");
    expect(
      (
        await fixture.groups.removeMember(
          owner!.userId,
          group.groupId,
          owner!.userId,
          fixture.signal,
        )
      ).kind,
    ).toBe("not_authorized");
    expect(
      (
        await fixture.groups.setRole(
          owner!.userId,
          group.groupId,
          { memberTenantId: member!.userId, role: "admin" },
          fixture.signal,
        )
      ).kind,
    ).toBe("changed");
    expect(
      (
        await fixture.groups.setRole(
          owner!.userId,
          group.groupId,
          { memberTenantId: member!.userId, role: "member" },
          fixture.signal,
        )
      ).kind,
    ).toBe("changed");
    expect(
      (
        await fixture.groups.removeMember(
          admin!.userId,
          group.groupId,
          member!.userId,
          fixture.signal,
        )
      ).kind,
    ).toBe("changed");
    expect(
      (await fixture.groups.list(member!.userId, { limit: 10 })).items,
    ).toHaveLength(0);
  } finally {
    await fixture.cleanup();
  }
});

test("membership mutations increment epochs once and retain unrelated cache rows for epoch rejection", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    await fixture.join(group.groupId, 1);
    await seedGroupCache(fixture.control, {
      id: "retained-cache",
      groupId: group.groupId,
      ownerTenantId: fixture.users[0]!.userId,
      chatKey: "a".repeat(64),
      accessEpoch: 3,
    });
    expect(
      await fixture.groups.leave(
        fixture.users[1]!.userId,
        group.groupId,
        fixture.signal,
      ),
    ).toEqual({ kind: "changed", accessEpoch: 4 });
    expect(
      await fixture.groups.leave(
        fixture.users[1]!.userId,
        group.groupId,
        fixture.signal,
      ),
    ).toEqual({ kind: "not_authorized" });
    const cache = await fixture.control.db
      .selectFrom("suggestion_cache")
      .select("access_epoch")
      .executeTakeFirstOrThrow();
    expect(cache.access_epoch).toBe(3);
    expect(
      (
        await fixture.control.db
          .selectFrom("groups")
          .select("access_epoch")
          .executeTakeFirstOrThrow()
      ).access_epoch,
    ).toBe(4);
    expect(
      await fixture.control.db
        .selectFrom("suggestion_cache")
        .innerJoin("groups", "groups.id", "suggestion_cache.group_id")
        .select("suggestion_cache.id")
        .whereRef("suggestion_cache.access_epoch", "=", "groups.access_epoch")
        .execute(),
    ).toHaveLength(0);
  } finally {
    await fixture.cleanup();
  }
});

test("paused and revoked groups reject new memberships without changing their epoch", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    const recipient = fixture.users[1]!;
    const invitation = await fixture.groups.invite(
      fixture.users[0]!.userId,
      group.groupId,
      { emails: [recipient.email], role: "member" },
      fixture.signal,
    );
    if (invitation.kind !== "invited")
      throw new Error("Expected an invitation");
    await fixture.control.run(
      fixture.control.db
        .updateTable("groups")
        .set({ status: "paused" })
        .where("id", "=", group.groupId),
    );
    expect(
      (
        await fixture.groups.acceptInvitation(
          recipient.userId,
          { email: recipient.email, emailVerified: true },
          invitation.invitations[0]!.invitationId,
          fixture.signal,
        )
      ).kind,
    ).toBe("invalid_invitation");
    await fixture.control.batch([
      fixture.control.db
        .updateTable("groups")
        .set({ status: "provisioning" })
        .where("id", "=", group.groupId),
      fixture.control.db
        .updateTable("entitlements")
        .set({ active: 0 })
        .where("group_id", "=", group.groupId),
    ]);
    expect(
      (
        await fixture.groups.acceptInvitation(
          recipient.userId,
          { email: recipient.email, emailVerified: true },
          invitation.invitations[0]!.invitationId,
          fixture.signal,
        )
      ).kind,
    ).toBe("invalid_invitation");
    expect(
      (
        await fixture.control.db
          .selectFrom("groups")
          .select("access_epoch")
          .executeTakeFirstOrThrow()
      ).access_epoch,
    ).toBe(2);
  } finally {
    await fixture.cleanup();
  }
});
