import { expect, test } from "bun:test";
import { openControlDb } from "@server/common/control-db/client";
import { createGroupQueries } from "@server/common/control-db/queries/groups";
import { makeGroupsFixture } from "../../../support/groups-fixture";
import { makeGroupProvisioning } from "../../../support/group-provisioning";

test("an invitation is hashed at rest and accepts only its verified recipient once", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    const recipient = fixture.users[1]!;
    const invitation = await fixture.groups.invite(
      fixture.users[0]!.userId,
      group.groupId,
      { email: recipient.email, role: "member" },
      fixture.signal,
    );
    expect(invitation.kind).toBe("invited");
    if (invitation.kind !== "invited")
      throw new Error("Expected an invitation");
    const stored = await fixture.control.db
      .selectFrom("group_invitations")
      .selectAll()
      .executeTakeFirstOrThrow();
    expect(stored.token_hash === invitation.token).toBe(false);
    expect(stored.token_hash.length).toBe(64);
    const payload = { token: invitation.token };
    expect(
      (
        await fixture.groups.join(
          fixture.users[2]!.userId,
          { email: fixture.users[2]!.email, emailVerified: true },
          payload,
          fixture.signal,
        )
      ).kind,
    ).toBe("invalid_invitation");
    expect(
      (
        await fixture.groups.join(
          recipient.userId,
          { email: recipient.email, emailVerified: false },
          payload,
          fixture.signal,
        )
      ).kind,
    ).toBe("invalid_invitation");
    const joined = await fixture.groups.join(
      recipient.userId,
      { email: recipient.email, emailVerified: true },
      payload,
      fixture.signal,
    );
    expect(joined).toEqual({
      kind: "joined",
      groupId: group.groupId,
      accessEpoch: 3,
    });
    expect(
      (
        await fixture.groups.join(
          recipient.userId,
          { email: recipient.email, emailVerified: true },
          payload,
          fixture.signal,
        )
      ).kind,
    ).not.toBe("joined");
    expect(
      (
        await fixture.control.db
          .selectFrom("groups")
          .select("access_epoch")
          .executeTakeFirstOrThrow()
      ).access_epoch,
    ).toBe(3);
    expect(
      (
        await fixture.groups.leave(
          recipient.userId,
          group.groupId,
          fixture.signal,
        )
      ).kind,
    ).toBe("changed");
    expect(
      (
        await fixture.groups.join(
          recipient.userId,
          { email: recipient.email, emailVerified: true },
          payload,
          fixture.signal,
        )
      ).kind,
    ).toBe("invalid_invitation");
    expect(
      await fixture.control.db
        .selectFrom("group_members")
        .select("tenant_id")
        .execute(),
    ).toHaveLength(1);
    expect(
      fixture.lines.some(
        (line) =>
          line.includes(invitation.token) || line.includes(recipient.email),
      ),
    ).toBe(false);
  } finally {
    await fixture.cleanup();
  }
});

test("two clients racing invitation revocation and consumption only grant the winning consumption", async () => {
  const fixture = await makeGroupsFixture();
  const second = await openControlDb({
    url: fixture.url,
    logger: fixture.logger,
  });
  try {
    const group = await fixture.createGroup();
    const recipient = fixture.users[1]!;
    const invitation = await fixture.groups.invite(
      fixture.users[0]!.userId,
      group.groupId,
      { email: recipient.email, role: "member" },
      fixture.signal,
    );
    if (invitation.kind !== "invited")
      throw new Error("Expected an invitation");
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
    const [revoked, joined] = await Promise.all([
      fixture.groups.revokeInvite(
        fixture.users[0]!.userId,
        group.groupId,
        invitation.invitationId,
        fixture.signal,
      ),
      peer.join(
        recipient.userId,
        { email: recipient.email, emailVerified: true },
        { token: invitation.token },
        fixture.signal,
      ),
    ]);
    const stored = await fixture.control.db
      .selectFrom("group_invitations")
      .select(["consumed_by", "revoked_at"])
      .executeTakeFirstOrThrow();
    const members = await fixture.control.db
      .selectFrom("group_members")
      .select("tenant_id")
      .where("tenant_id", "=", recipient.userId)
      .execute();
    if (joined.kind === "joined") {
      expect(stored.consumed_by === recipient.userId).toBe(true);
      expect(stored.revoked_at).toBeNull();
      expect(revoked.kind).toBe("existing");
      expect(members).toHaveLength(1);
    } else {
      expect(joined.kind).toBe("invalid_invitation");
      expect(stored.consumed_by).toBeNull();
      expect(stored.revoked_at).not.toBeNull();
      expect(revoked.kind).toBe("revoked");
      expect(members).toHaveLength(0);
    }
  } finally {
    await second.close();
    await fixture.cleanup();
  }
});

test("invitation expiry uses the injected clock boundary and revocation never grants membership", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    const recipient = fixture.users[1]!;
    const first = await fixture.groups.invite(
      fixture.users[0]!.userId,
      group.groupId,
      { email: recipient.email, role: "member" },
      fixture.signal,
    );
    if (first.kind !== "invited") throw new Error("Expected an invitation");
    expect(first.expiresAt).toBe(1010);
    fixture.clock.advance(10);
    expect(
      (
        await fixture.groups.join(
          recipient.userId,
          { email: recipient.email, emailVerified: true },
          { token: first.token },
          fixture.signal,
        )
      ).kind,
    ).toBe("invalid_invitation");
    const second = await fixture.groups.invite(
      fixture.users[0]!.userId,
      group.groupId,
      { email: recipient.email, role: "member" },
      fixture.signal,
    );
    if (second.kind !== "invited") throw new Error("Expected an invitation");
    expect(
      (
        await fixture.groups.revokeInvite(
          fixture.users[2]!.userId,
          group.groupId,
          second.invitationId,
          fixture.signal,
        )
      ).kind,
    ).toBe("not_authorized");
    expect(
      (
        await fixture.groups.revokeInvite(
          fixture.users[0]!.userId,
          group.groupId,
          second.invitationId,
          fixture.signal,
        )
      ).kind,
    ).toBe("revoked");
    expect(
      (
        await fixture.groups.join(
          recipient.userId,
          { email: recipient.email, emailVerified: true },
          { token: second.token },
          fixture.signal,
        )
      ).kind,
    ).toBe("invalid_invitation");
    expect(
      await fixture.control.db
        .selectFrom("group_members")
        .select("tenant_id")
        .execute(),
    ).toHaveLength(1);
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

test("concurrent acceptance adds one member and advances its group's epoch once", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    const recipient = fixture.users[1]!;
    const invitation = await fixture.groups.invite(
      fixture.users[0]!.userId,
      group.groupId,
      { email: recipient.email, role: "member" },
      fixture.signal,
    );
    if (invitation.kind !== "invited")
      throw new Error("Expected an invitation");
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        fixture.groups.join(
          recipient.userId,
          { email: recipient.email, emailVerified: true },
          { token: invitation.token },
          fixture.signal,
        ),
      ),
    );
    expect(results.filter((result) => result.kind === "joined")).toHaveLength(
      1,
    );
    expect(
      await fixture.control.db
        .selectFrom("group_members")
        .select("tenant_id")
        .execute(),
    ).toHaveLength(2);
    expect(
      (
        await fixture.control.db
          .selectFrom("groups")
          .select("access_epoch")
          .executeTakeFirstOrThrow()
      ).access_epoch,
    ).toBe(3);
  } finally {
    await fixture.cleanup();
  }
});
