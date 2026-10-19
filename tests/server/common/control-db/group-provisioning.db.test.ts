import { expect, test } from "bun:test";
import {
  makeGroupsFixture,
  seedGroupGrant,
} from "../../../support/groups-fixture";

test("a full queue leaves a valid invitation, membership and tenant untouched until join can commit", async () => {
  const fixture = await makeGroupsFixture(3, 1);
  try {
    const group = await fixture.createGroup();
    const member = fixture.users[1]!;
    await fixture.control.run(
      fixture.control.db
        .deleteFrom("tenants")
        .where("user_id", "=", member.userId),
    );
    const invitation = await fixture.groups.invite(
      fixture.users[0]!.userId,
      group.groupId,
      { emails: [member.email], role: "member" },
      fixture.signal,
    );
    if (invitation.kind !== "invited") throw new Error("Expected invitation");
    const storedInvitation = await fixture.control.db
      .selectFrom("group_invitations")
      .selectAll()
      .executeTakeFirstOrThrow();
    await fixture.jobs.enqueue(
      {
        kind: "apply_outbox",
        idempotencyKey: "join-blocker",
        priority: 0,
        payload: { tenantId: fixture.users[0]!.userId },
      },
      fixture.signal,
    );
    const recipient = { email: member.email, emailVerified: true };
    expect(
      await fixture.groups.acceptInvitation(
        member.userId,
        recipient,
        "unknown-invitation",
        fixture.signal,
      ),
    ).toEqual({ kind: "invalid_invitation" });
    expect(
      await fixture.groups.acceptInvitation(
        member.userId,
        recipient,
        invitation.invitations[0]!.invitationId,
        fixture.signal,
      ),
    ).toEqual({ kind: "capacity_exhausted" });
    expect(
      await fixture.control.db
        .selectFrom("tenants")
        .select("user_id")
        .where("user_id", "=", member.userId)
        .execute(),
    ).toHaveLength(0);
    expect(
      await fixture.control.db
        .selectFrom("group_members")
        .select("tenant_id")
        .where("group_id", "=", group.groupId)
        .execute(),
    ).toEqual([{ tenant_id: fixture.users[0]!.userId }]);
    expect(
      await fixture.control.db
        .selectFrom("group_invitations")
        .selectAll()
        .executeTakeFirstOrThrow(),
    ).toEqual(storedInvitation);
    const blocker = await fixture.jobs.claim(
      { owner: "join-fixture", kinds: ["apply_outbox"], leaseMs: 100 },
      fixture.signal,
    );
    if (blocker === null) throw new Error("Expected queued blocker");
    await fixture.jobs.complete(
      {
        jobId: blocker.id,
        owner: "join-fixture",
        leaseGeneration: blocker.lease_generation,
        resultSummary: {},
      },
      fixture.signal,
    );
    expect(
      (
        await fixture.groups.acceptInvitation(
          member.userId,
          recipient,
          invitation.invitations[0]!.invitationId,
          fixture.signal,
        )
      ).kind,
    ).toBe("joined");
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select("kind")
        .where("state", "=", "queued")
        .execute(),
    ).toEqual([{ kind: "provision_tenant" }]);
    expect(
      (
        await fixture.control.db
          .selectFrom("tenants")
          .select("state")
          .where("user_id", "=", member.userId)
          .executeTakeFirstOrThrow()
      ).state,
    ).toBe("pending");
    expect(
      (
        await fixture.control.db
          .selectFrom("groups")
          .select("status")
          .where("id", "=", group.groupId)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe("active");
  } finally {
    await fixture.cleanup();
  }
});

test("ready owners still replay while the queue is full and paused replay never reactivates", async () => {
  const fixture = await makeGroupsFixture(3, 1);
  try {
    const group = await fixture.createGroup();
    const owner = fixture.users[0]!.userId;
    await fixture.jobs.enqueue(
      {
        kind: "apply_outbox",
        idempotencyKey: "ready-blocker",
        priority: 0,
        payload: { tenantId: owner },
      },
      fixture.signal,
    );
    expect(
      await fixture.groups.create(
        owner,
        { operationId: "create-group", name: "Synthetic paid group" },
        fixture.signal,
      ),
    ).toEqual({ ...group, kind: "existing" });
    expect(
      await fixture.groups.create(
        owner,
        { operationId: "create-group", name: "Conflicting name" },
        fixture.signal,
      ),
    ).toEqual({ kind: "operation_conflict" });
    expect(
      await fixture.control.db.selectFrom("jobs").select("kind").execute(),
    ).toEqual([{ kind: "apply_outbox" }]);
    await seedGroupGrant(fixture.control, owner, "ready-while-full");
    const ready = await fixture.groups.create(
      owner,
      { operationId: "ready-new", name: "Synthetic ready group" },
      fixture.signal,
    );
    expect(ready.kind).toBe("created");
    if (ready.kind !== "created")
      throw new Error("Expected ready creation while full");
    expect(ready.status).toBe("active");
    await fixture.control.run(
      fixture.control.db
        .updateTable("groups")
        .set({ status: "paused" })
        .where("id", "=", group.groupId),
    );
    expect(
      await fixture.groups.create(
        owner,
        { operationId: "create-group", name: "Synthetic paid group" },
        fixture.signal,
      ),
    ).toEqual({ ...group, kind: "existing", status: "paused" });
    expect(
      (
        await fixture.control.db
          .selectFrom("groups")
          .select("status")
          .where("id", "=", group.groupId)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe("paused");
  } finally {
    await fixture.cleanup();
  }
});

test("a matching durable provisioning job permits creation replay while the queue is full", async () => {
  const fixture = await makeGroupsFixture(1, 1);
  try {
    const owner = fixture.users[0]!.userId;
    await fixture.control.run(fixture.control.db.deleteFrom("tenants"));
    const created = await fixture.createGroup();
    expect(created.status).toBe("provisioning");
    expect(
      await fixture.groups.create(
        owner,
        { operationId: "create-group", name: "Synthetic paid group" },
        fixture.signal,
      ),
    ).toEqual({ ...created, kind: "existing" });
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select(["kind", "state"])
        .execute(),
    ).toEqual([{ kind: "provision_tenant", state: "queued" }]);
    expect(
      await fixture.control.db.selectFrom("tenants").select("state").execute(),
    ).toEqual([{ state: "pending" }]);
    expect(
      await fixture.control.db.selectFrom("groups").select("id").execute(),
    ).toHaveLength(1);
  } finally {
    await fixture.cleanup();
  }
});
