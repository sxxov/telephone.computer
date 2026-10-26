import { expect, test } from "bun:test";
import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import { migrateControlDb } from "@server/common/control-db/migrate";
import { createGroupQueries } from "@server/common/control-db/queries/groups";
import { sql } from "kysely";
import { rewindLlmSpendLimit } from "../../../support/control-db-rewind";
import { makeGroupsFixture } from "../../../support/groups-fixture";
import { makeGroupProvisioning } from "../../../support/group-provisioning";

// Invites matched to the invitee's sign-in email (C137): no token, a list for the address the person signed in
// with, accept or decline by id, and the seat limit of the Space's plan (C134).

type Fixture = Awaited<ReturnType<typeof makeGroupsFixture>>;
/** What the helpers read of a fixture; its control database goes in on its own, as a handle. */
type Parts = r<Pick<Fixture, "users" | "signal" | "groups">>;

const verified = (user: r<{ email: string }>) => ({
  email: user.email,
  emailVerified: true,
});

/** The owner (user 0) invites the addresses; the answer's invitations, or a thrown refusal. */
async function invite(
  fixture: Parts,
  groupId: string,
  emails: readonly string[],
) {
  const result = await fixture.groups.invite(
    fixture.users[0]!.userId,
    groupId,
    { emails: [...emails], role: "member" },
    fixture.signal,
  );
  if (result.kind !== "invited") throw new Error(result.kind);
  return result.invitations;
}

/** What the person at `index` sees waiting for their address. */
async function received(fixture: Parts, index: number, emailVerified = true) {
  const user = fixture.users[index]!;
  const result = await fixture.groups.receivedInvitations(
    user.userId,
    { email: user.email, emailVerified },
    { limit: 50 },
  );
  return result.items;
}

function accept(fixture: Parts, index: number, invitationId: string) {
  const user = fixture.users[index]!;
  return fixture.groups.acceptInvitation(
    user.userId,
    verified(user),
    invitationId,
    fixture.signal,
  );
}

async function memberCount(control: ControlDb) {
  return (
    await control.db.selectFrom("group_members").select("tenant_id").execute()
  ).length;
}

test("an invite shows only to its verified address, stores no token, and accepting joins once", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    const recipient = fixture.users[1]!;
    const [invitation] = await invite(fixture, group.groupId, [
      recipient.email,
    ]);
    expect(invitation!.email).toBe(recipient.email);
    expect(
      Object.keys(
        await fixture.control.db
          .selectFrom("group_invitations")
          .selectAll()
          .executeTakeFirstOrThrow(),
      ),
    ).not.toContain("token_hash");
    expect(await received(fixture, 1)).toEqual([
      {
        invitationId: invitation!.invitationId,
        groupId: group.groupId,
        spaceName: "Synthetic paid group",
        invitedBy: "Synthetic group member",
        role: "member",
        expiresAt: 1010,
      },
    ]);
    // Another person, and the recipient with an unverified address, see nothing and cannot accept it.
    expect(await received(fixture, 2)).toEqual([]);
    expect(await received(fixture, 1, false)).toEqual([]);
    expect((await accept(fixture, 2, invitation!.invitationId)).kind).toBe(
      "invalid_invitation",
    );
    expect(
      (
        await fixture.groups.acceptInvitation(
          recipient.userId,
          { email: recipient.email, emailVerified: false },
          invitation!.invitationId,
          fixture.signal,
        )
      ).kind,
    ).toBe("invalid_invitation");
    expect(await accept(fixture, 1, invitation!.invitationId)).toEqual({
      kind: "joined",
      groupId: group.groupId,
      accessEpoch: 3,
    });
    expect((await accept(fixture, 1, invitation!.invitationId)).kind).not.toBe(
      "joined",
    );
    expect(await received(fixture, 1)).toEqual([]);
    expect(
      (
        await fixture.groups.leave(
          recipient.userId,
          group.groupId,
          fixture.signal,
        )
      ).kind,
    ).toBe("changed");
    // A spent invite does not let a person who left back in: the owner invites them again.
    expect((await accept(fixture, 1, invitation!.invitationId)).kind).toBe(
      "invalid_invitation",
    );
    expect(await memberCount(fixture.control)).toBe(1);
    expect(fixture.lines.some((line) => line.includes(recipient.email))).toBe(
      false,
    );
  } finally {
    await fixture.cleanup();
  }
});

test("one request invites every address once, the owner lists them a page at a time, and a full Space invites nobody", async () => {
  const fixture = await makeGroupsFixture(4);
  try {
    const group = await fixture.createGroup();
    const emails = fixture.users.slice(1).map((user) => user.email);
    const invitations = await invite(fixture, group.groupId, [
      ...emails,
      emails[0]!,
    ]);
    expect(invitations.map((item) => item.email).sort()).toEqual(
      [...emails].sort(),
    );
    const owner = fixture.users[0]!.userId;
    const first = await fixture.groups.listInvitations(owner, group.groupId, {
      limit: 2,
    });
    if (first.kind !== "listed") throw new Error(first.kind);
    expect(first.items).toHaveLength(2);
    expect(first.next).not.toBeNull();
    const rest = await fixture.groups.listInvitations(owner, group.groupId, {
      limit: 2,
      after: first.next!,
    });
    if (rest.kind !== "listed") throw new Error(rest.kind);
    expect(rest.next).toBeNull();
    expect(
      [...first.items, ...rest.items].map((item) => item.email).sort(),
    ).toEqual([...emails].sort());
    expect(
      (
        await fixture.groups.listInvitations(
          fixture.users[1]!.userId,
          group.groupId,
          { limit: 2 },
        )
      ).kind,
    ).toBe("not_authorized");
    await fixture.control.run(
      fixture.control.db
        .updateTable("entitlements")
        .set({ seats: 1 })
        .where("group_id", "=", group.groupId),
    );
    expect(
      await fixture.groups.invite(
        owner,
        group.groupId,
        { emails: ["late@example.test"], role: "member" },
        fixture.signal,
      ),
    ).toEqual({ kind: "seat_limit" });
    expect(
      await fixture.control.db
        .selectFrom("group_invitations")
        .select("id")
        .where("email", "=", "late@example.test")
        .execute(),
    ).toEqual([]);
    // An invite sent before the Space filled up is refused when accepted, and stays unspent.
    expect(await accept(fixture, 1, invitations[0]!.invitationId)).toEqual({
      kind: "seat_limit",
    });
    expect(await received(fixture, 1)).toHaveLength(1);
  } finally {
    await fixture.cleanup();
  }
});

test("declining hides the invite until the owner invites the address again", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    const recipient = fixture.users[1]!;
    const [invitation] = await invite(fixture, group.groupId, [
      recipient.email,
    ]);
    const id = invitation!.invitationId;
    const decline = (index: number) =>
      fixture.groups.declineInvitation(
        verified(fixture.users[index]!),
        id,
        fixture.signal,
      );
    expect(await decline(2)).toEqual({ kind: "invalid_invitation" });
    expect(await decline(1)).toEqual({ kind: "declined" });
    expect(await decline(1)).toEqual({ kind: "existing" });
    expect(await received(fixture, 1)).toEqual([]);
    expect((await accept(fixture, 1, id)).kind).toBe("invalid_invitation");
    const listed = await fixture.groups.listInvitations(
      fixture.users[0]!.userId,
      group.groupId,
      { limit: 10 },
    );
    expect(listed).toEqual({ kind: "listed", items: [], next: null });
    const [again] = await invite(fixture, group.groupId, [recipient.email]);
    expect(again!.invitationId).toBe(id);
    expect(
      (await received(fixture, 1)).map((item) => item.invitationId),
    ).toEqual([id]);
    expect((await accept(fixture, 1, id)).kind).toBe("joined");
  } finally {
    await fixture.cleanup();
  }
});

test("an invite to a Space that is not paid waits unseen and shows once its plan is active again", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    const [invitation] = await invite(fixture, group.groupId, [
      fixture.users[1]!.email,
    ]);
    const paid = (active: 0 | 1) =>
      fixture.control.run(
        fixture.control.db
          .updateTable("entitlements")
          .set({ active })
          .where("group_id", "=", group.groupId),
      );
    await paid(0);
    expect(await received(fixture, 1)).toEqual([]);
    expect((await accept(fixture, 1, invitation!.invitationId)).kind).toBe(
      "invalid_invitation",
    );
    await paid(1);
    expect(await received(fixture, 1)).toHaveLength(1);
    expect((await accept(fixture, 1, invitation!.invitationId)).kind).toBe(
      "joined",
    );
  } finally {
    await fixture.cleanup();
  }
});

test("two clients racing a revoke and an accept only grant the winning accept", async () => {
  const fixture = await makeGroupsFixture();
  const second = await openControlDb({
    url: fixture.url,
    logger: fixture.logger,
  });
  try {
    const group = await fixture.createGroup();
    const recipient = fixture.users[1]!;
    const [invitation] = await invite(fixture, group.groupId, [
      recipient.email,
    ]);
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
        invitation!.invitationId,
        fixture.signal,
      ),
      peer.acceptInvitation(
        recipient.userId,
        verified(recipient),
        invitation!.invitationId,
        fixture.signal,
      ),
    ]);
    const stored = await fixture.control.db
      .selectFrom("group_invitations")
      .select(["consumed_by", "revoked_at"])
      .executeTakeFirstOrThrow();
    if (joined.kind === "joined") {
      expect(stored.consumed_by).toBe(recipient.userId);
      expect(stored.revoked_at).toBeNull();
      expect(revoked.kind).toBe("existing");
      expect(await memberCount(fixture.control)).toBe(2);
    } else {
      expect(joined.kind).toBe("invalid_invitation");
      expect(stored.consumed_by).toBeNull();
      expect(stored.revoked_at).not.toBeNull();
      expect(revoked.kind).toBe("revoked");
      expect(await memberCount(fixture.control)).toBe(1);
    }
  } finally {
    await second.close();
    await fixture.cleanup();
  }
});

test("expiry follows the injected clock, and only the owner or an admin revokes", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    const recipient = fixture.users[1]!;
    const [first] = await invite(fixture, group.groupId, [recipient.email]);
    expect(first!.expiresAt).toBe(1010);
    fixture.clock.advance(10);
    expect(await received(fixture, 1)).toEqual([]);
    expect((await accept(fixture, 1, first!.invitationId)).kind).toBe(
      "invalid_invitation",
    );
    const [second] = await invite(fixture, group.groupId, [recipient.email]);
    const revoke = (index: number) =>
      fixture.groups.revokeInvite(
        fixture.users[index]!.userId,
        group.groupId,
        second!.invitationId,
        fixture.signal,
      );
    expect((await revoke(2)).kind).toBe("not_authorized");
    expect((await revoke(0)).kind).toBe("revoked");
    expect((await accept(fixture, 1, second!.invitationId)).kind).toBe(
      "invalid_invitation",
    );
    expect(await memberCount(fixture.control)).toBe(1);
  } finally {
    await fixture.cleanup();
  }
});

test("concurrent accepts add one member and advance the Space's epoch once", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    const [invitation] = await invite(fixture, group.groupId, [
      fixture.users[1]!.email,
    ]);
    const results = await Promise.all(
      Array.from({ length: 10 }, () =>
        accept(fixture, 1, invitation!.invitationId),
      ),
    );
    expect(results.filter((result) => result.kind === "joined")).toHaveLength(
      1,
    );
    expect(await memberCount(fixture.control)).toBe(2);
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

test("migration 0030 keeps the newest invite per Space and address, normalised, without its token", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    const db = fixture.control.db;
    // The table as 0003 made it, holding what the code-based invites wrote, and 0030 not yet run.
    await rewindLlmSpendLimit(db);
    await sql`DROP TABLE group_invitations`.execute(db);
    await sql`DELETE FROM control_migrations WHERE name = '0030-email-invitations'`.execute(
      db,
    );
    await sql`CREATE TABLE group_invitations (
      id TEXT NOT NULL PRIMARY KEY,
      group_id TEXT NOT NULL REFERENCES groups (id) ON DELETE CASCADE,
      invited_by TEXT NOT NULL, email TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'member')),
      token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
      created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL CHECK (expires_at > created_at),
      consumed_by TEXT, consumed_at INTEGER, revoked_at INTEGER,
      CHECK ((consumed_by IS NULL) = (consumed_at IS NULL)))`.execute(db);
    const owner = fixture.users[0]!.userId;
    const row = (id: string, email: string, createdAt: number) =>
      sql`(${id}, ${group.groupId}, ${owner}, ${email}, 'member', ${id.padEnd(64, "0")}, ${createdAt}, ${createdAt + 10})`;
    await sql`INSERT INTO group_invitations
      (id, group_id, invited_by, email, role, token_hash, created_at, expires_at)
      VALUES ${sql.join([
        row("a", "Ana@Example.test", 1000),
        row("b", "ana@example.test ", 1005),
        row("c", "ben@example.test", 1000),
      ])}`.execute(db);
    // 0030, and 0031 and 0032 after it.
    expect(await migrateControlDb(db)).toBe(3);
    expect(
      await db
        .selectFrom("group_invitations")
        .select(["id", "email", "declined_at"])
        .orderBy("id")
        .execute(),
    ).toEqual([
      { id: "b", email: "ana@example.test", declined_at: null },
      { id: "c", email: "ben@example.test", declined_at: null },
    ]);
    await expect(
      sql`INSERT INTO group_invitations (id, group_id, invited_by, email, role, created_at, expires_at)
        VALUES ('d', ${group.groupId}, ${owner}, 'Upper@example.test', 'member', 1, 2)`.execute(
        db,
      ),
    ).rejects.toMatchObject({ code: "SQLITE_CONSTRAINT_CHECK" });
  } finally {
    await fixture.cleanup();
  }
});
