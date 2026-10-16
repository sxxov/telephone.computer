import type { ControlDb } from "@server/common/control-db/client";
import {
  deleteAccount,
  takeDeletionAttempt,
} from "@server/common/control-db/queries/account-deletion";
import {
  markErased,
  nextErasure,
  removeUserRows,
  settleJobs,
} from "@server/common/control-db/queries/account-erasure";
import { markPushRevoked } from "@server/common/control-db/queries/push-revocations";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { entriesOf } from "../../../support/change-feed";
import { makeDevicesFixture } from "../../../support/devices-fixture";
import { seedGroupCache } from "../../../support/groups-fixture";

// Account deletion (P3-15): one batch ends the user's devices and sessions, deletes the groups they own,
// removes them from every other group and tombstones the user row; the erasure sweep's bounded steps then
// remove what the user's id names, and a repeat of either changes nothing.
const SIGNAL = new AbortController().signal;
const EMAIL = "group-user-0@example.test";
const EXTRA_CHATS = 5;
const LIMIT = 2;
const DIGEST = "a".repeat(64);

type Fixture = Awaited<ReturnType<typeof makeDevicesFixture>>;

async function count(control: ControlDb, query: string): Promise<number> {
  const result = await sql<{
    count: number;
  }>`SELECT count(*) AS count FROM ${sql.raw(query)}`.execute(control.db);
  return Number(result.rows[0]!.count);
}

/** The deleted user (0) owns a second group, and belongs to user 2's group with chats assigned there. */
async function seedState(
  control: ControlDb,
  devices: r<Fixture["devices"]>,
  fixture: r<
    Pick<
      Fixture,
      "users" | "chatKeys" | "otherGroupId" | "groupId" | "sessions"
    >
  >,
  now: number,
) {
  const { users, chatKeys, otherGroupId } = fixture;
  const [user, member, other] = users.map((entry) => entry.userId) as [
    string,
    string,
    string,
  ];
  for (const index of [0, 1]) {
    const registered = await devices.register(
      user,
      fixture.sessions[0]![index]!.id,
      { installationId: `installation-${index}` },
      SIGNAL,
    );
    expect(registered.kind).toBe("registered");
  }
  await control.batch([
    sql`INSERT INTO groups (id, owner_tenant_id, status, name, created_at)
      VALUES ('second-group', ${user}, 'active', 'Second group', ${now})`,
    sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at)
      VALUES ('second-group', ${user}, 'owner', ${now}),
        (${otherGroupId}, ${user}, 'member', ${now})`,
    sql`INSERT INTO pilot_grants (id, tenant_id, issued_at, consumed_group_id)
      VALUES ('second-grant', ${user}, ${now}, 'second-group'),
        ('unused-grant', ${user}, ${now}, NULL)`,
    sql`INSERT INTO entitlements (group_id, grant_id, active, activated_at)
      VALUES ('second-group', 'second-grant', 1, ${now})`,
    control.db.insertInto("group_assignments").values(
      chatKeys.map((chatKey) => ({
        id: `joined-${chatKey}`,
        group_id: otherGroupId,
        owner_tenant_id: user,
        mode: "chat" as const,
        chat_key: chatKey,
        created_at: now,
      })),
    ),
    // The deleted user's own chats, beyond the two the fixture registers.
    control.db.insertInto("chats").values(
      Array.from({ length: EXTRA_CHATS }, (_, index) => ({
        id: `extra-chat-${index}`,
        owner_tenant_id: user,
        chat_key: (100 + index).toString(16).padStart(64, "0"),
        network: "whatsapp" as const,
        account_id: "extra-account",
        realm_id: null,
        conversation_id: `extra-${index}`,
      })),
    ),
    sql`INSERT INTO history_runs (id, tenant_id, chat_key, state, windows_total, windows_committed, created_at, updated_at)
      VALUES ('run-1', ${user}, ${chatKeys[0]!}, 'active', 1, 0, ${now}, ${now}),
        ('run-2', ${user}, ${chatKeys[1]!}, 'done', 1, 1, ${now}, ${now}),
        ('run-other', ${other}, ${chatKeys[1]!}, 'done', 1, 1, ${now}, ${now})`,
    sql`INSERT INTO history_run_windows (history_run_id, window_index, from_seq, through_seq, message_count, digest)
      VALUES ('run-1', 0, 1, 10, 10, ${DIGEST}), ('run-other', 0, 1, 10, 10, ${DIGEST})`,
    sql`INSERT INTO chat_progress (tenant_id, chat_key, processed_through_seq, processed_through_at, updated_at)
      VALUES (${user}, ${chatKeys[0]!}, 5, ${now}, ${now}), (${other}, ${chatKeys[0]!}, 5, ${now}, ${now})`,
    sql`INSERT INTO usage_ledger (job_id, group_id, tenant_id, task, model, usage_known, reserved_cost_micros, attempt, created_at)
      VALUES ('usage-job-1', ${fixture.groupId}, ${user}, 'extract', 'm', 0, 5, 1, ${now}),
        ('usage-job-2', NULL, ${user}, 'embed', 'm', 0, 5, 1, ${now}),
        ('usage-job-3', ${otherGroupId}, ${other}, 'extract', 'm', 0, 5, 1, ${now})`,
    sql`INSERT INTO tenant_outbox_pending (tenant_id, pending_seq, since) VALUES (${user}, 1, ${now})`,
    sql`INSERT INTO jobs (id, kind, tenant_id, idempotency_key, priority, max_attempts, run_after, created_at, updated_at, payload)
      VALUES ('queued-job', 'embed_backfill', ${user}, 'queued-key', 0, 3, ${now}, ${now}, ${now}, '{}'),
        ('leased-job', 'apply_outbox', ${user}, 'leased-key', 0, 3, ${now}, ${now}, ${now}, '{}'),
        ('done-job', 'migrate_tenant', ${user}, 'done-key', 0, 3, ${now}, ${now}, ${now}, '{}'),
        ('other-job', 'embed_backfill', ${other}, 'other-key', 0, 3, ${now}, ${now}, ${now}, '{}'),
        ('mail-job', 'send_email', NULL, 'mail-key', 0, 3, ${now}, ${now}, ${now},
          ${JSON.stringify({ template: "verify_email", to: EMAIL, url: "https://example.test/v" })}),
        ('other-mail-job', 'send_email', NULL, 'other-mail-key', 0, 3, ${now}, ${now}, ${now},
          ${JSON.stringify({ template: "verify_email", to: "other@example.test", url: "https://example.test/v" })})`,
    sql`UPDATE jobs SET state = 'leased', lease_owner = 'worker', lease_expires_at = ${now + 60_000}
      WHERE id = 'leased-job'`,
    sql`UPDATE jobs SET state = 'succeeded' WHERE id = 'done-job'`,
    sql`INSERT INTO verification (id, identifier, value, expiresAt, createdAt, updatedAt)
      VALUES ('verification-1', ${EMAIL}, 'x', ${new Date(now).toISOString()}, ${new Date(now).toISOString()}, ${new Date(now).toISOString()}),
        ('verification-2', 'reset-password:token', ${user}, ${new Date(now).toISOString()}, ${new Date(now).toISOString()}, ${new Date(now).toISOString()}),
        ('verification-3', 'someone@example.test', 'x', ${new Date(now).toISOString()}, ${new Date(now).toISOString()}, ${new Date(now).toISOString()})`,
    sql`INSERT INTO group_invitations (id, group_id, invited_by, email, role, token_hash, created_at, expires_at)
      VALUES ('sent-by-user', 'second-group', ${user}, 'friend@example.test', 'member', ${"b".repeat(64)}, ${now}, ${now + 1000}),
        ('sent-to-user', ${otherGroupId}, ${other}, ${EMAIL}, 'member', ${"c".repeat(64)}, ${now}, ${now + 1000}),
        ('unrelated', ${otherGroupId}, ${other}, 'friend@example.test', 'member', ${"d".repeat(64)}, ${now}, ${now + 1000})`,
  ]);
  // Two caches in the other group: one cites the deleted user's memory, one only the other owner's.
  const epoch = await control.db
    .selectFrom("groups")
    .select("access_epoch")
    .where("id", "=", otherGroupId)
    .executeTakeFirstOrThrow();
  await seedGroupCache(control, {
    id: "cites-user",
    groupId: otherGroupId,
    ownerTenantId: user,
    chatKey: chatKeys[0]!,
    accessEpoch: epoch.access_epoch,
  });
  await seedGroupCache(control, {
    id: "cites-other",
    groupId: otherGroupId,
    ownerTenantId: other,
    chatKey: chatKeys[0]!,
    accessEpoch: epoch.access_epoch,
  });
  await control.run(
    sql`INSERT INTO upload_locks (tenant_id, chat_key, device_id, generation, expires_at)
      SELECT ${user}, ${chatKeys[0]!}, id, 1, ${now + 60_000} FROM devices WHERE user_id = ${user} LIMIT 1`,
  );
  return { user, member, other };
}

/** Each group's access epoch and deletion time, by id. */
async function epochs(control: ControlDb, ids: readonly string[]) {
  const rows = await control.db
    .selectFrom("groups")
    .select(["id", "access_epoch", "deleted_at"])
    .where("id", "in", ids)
    .execute();
  return Object.fromEntries(
    rows.map((row) => [row.id, [row.access_epoch, row.deleted_at]]),
  );
}

/** Removes rows until a batch finds none; how many batches removed something. */
async function drain(
  control: ControlDb,
  removal: r<Parameters<typeof removeUserRows>[1]>,
) {
  let batches = 0;
  while ((await removeUserRows(control, removal, SIGNAL)) > 0) batches += 1;
  return batches;
}

test("deleting an account ends its devices, deletes its groups, leaves the others and tombstones the user, once", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const { control } = fixture;
    const { user, member, other } = await seedState(
      fixture.control,
      fixture.devices,
      fixture,
      fixture.clock.now(),
    );
    const groups = [fixture.groupId, "second-group", fixture.otherGroupId];
    const before = await epochs(control, groups);
    const [firstEpoch, secondEpoch, joinedEpoch] = groups.map(
      (id) => before[id]![0]!,
    ) as [number, number, number];
    fixture.clock.advance(5);
    const now = fixture.clock.now();

    expect(await deleteAccount(control, user, now, SIGNAL)).toEqual({
      kind: "deleted",
    });

    // The tombstone keeps the id and the times, with no name and no address.
    expect(
      await control.db
        .selectFrom("user")
        .select([
          "id",
          "name",
          "email",
          "emailVerified",
          "deleted_at",
          "erased_at",
        ])
        .where("id", "=", user)
        .executeTakeFirstOrThrow(),
    ).toEqual({
      id: user,
      name: "",
      email: `deleted:${user}`,
      emailVerified: 0,
      deleted_at: now,
      erased_at: null,
    });
    expect(await count(control, `account WHERE "userId" = '${user}'`)).toBe(0);
    expect(await count(control, `verification`)).toBe(1);
    expect(await count(control, `jobs WHERE kind = 'send_email'`)).toBe(1);
    // Every session of the user ended and each device is revoked; other users' sessions stay.
    expect(await count(control, `session WHERE "userId" = '${user}'`)).toBe(0);
    expect(await count(control, `session WHERE "userId" = '${other}'`)).toBe(3);
    expect(
      await control.db
        .selectFrom("devices")
        .select("revoked_at")
        .where("user_id", "=", user)
        .execute(),
    ).toEqual([{ revoked_at: now }, { revoked_at: now }]);
    // Owned groups are deleted for their members; the joined group lives on, one epoch later.
    expect(await epochs(control, groups)).toEqual({
      [fixture.groupId]: [firstEpoch + 1, now],
      "second-group": [secondEpoch + 1, now],
      [fixture.otherGroupId]: [joinedEpoch + 1, null],
    });
    expect(
      await control.db
        .selectFrom("entitlements")
        .select(["group_id", "active"])
        .where("group_id", "in", [fixture.groupId, "second-group"])
        .orderBy("group_id")
        .execute(),
    ).toEqual([
      { group_id: fixture.groupId, active: 0 },
      { group_id: "second-group", active: 0 },
    ]);
    expect(
      await count(control, `group_members WHERE tenant_id = '${user}'`),
    ).toBe(0);
    expect(
      await count(
        control,
        `group_assignments WHERE owner_tenant_id = '${user}'`,
      ),
    ).toBe(0);
    expect(
      await count(
        control,
        `group_assignments WHERE owner_tenant_id = '${other}'`,
      ),
    ).toBeGreaterThan(0);
    expect(
      await count(
        control,
        `group_members WHERE group_id = '${fixture.otherGroupId}' AND tenant_id = '${other}'`,
      ),
    ).toBe(1);
    // Each member who stays reads the change in its feed; the deleted user's feed holds nothing.
    expect(await entriesOf(control, member)).toEqual([
      { kind: "group_members", groupId: fixture.groupId },
      { kind: "group_chats", groupId: fixture.groupId },
    ]);
    expect(await entriesOf(control, other)).toEqual([
      { kind: "group_members", groupId: fixture.otherGroupId },
      { kind: "group_chats", groupId: fixture.otherGroupId },
    ]);
    expect(
      await count(control, `change_entries WHERE user_id = '${user}'`),
    ).toBe(0);
    // Waiting jobs are cancelled; invitations the user sent or received are gone.
    expect(
      (
        await control.db
          .selectFrom("jobs")
          .select(["id", "state"])
          .where("tenant_id", "=", user)
          .orderBy("id")
          .execute()
      ).map((job) => [job.id, job.state]),
    ).toEqual([
      ["done-job", "succeeded"],
      ["leased-job", "leased"],
      ["queued-job", "cancelled"],
    ]);
    expect(
      (
        await control.db.selectFrom("group_invitations").select("id").execute()
      ).map((row) => row.id),
    ).toEqual(["unrelated"]);

    // A repeat changes nothing: not the epochs, not the feeds.
    const settled = await epochs(control, groups);
    const feed = await entriesOf(control, other);
    expect(await deleteAccount(control, user, now + 1, SIGNAL)).toEqual({
      kind: "existing",
    });
    expect(await epochs(control, groups)).toEqual(settled);
    expect(await entriesOf(control, other)).toEqual(feed);
    expect(await nextErasure(control)).toBe(user);
  } finally {
    await fixture.cleanup();
  }
});

test("erasure waits for a leased job, removes the user's rows a bounded batch at a time, and is finished once", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const { control } = fixture;
    const { user, other } = await seedState(
      fixture.control,
      fixture.devices,
      fixture,
      fixture.clock.now(),
    );
    await control.run(
      sql`INSERT INTO tenants (user_id, db_name, db_host, schema_version, state)
        VALUES ('unrelated-tenant', 'unrelated-tenant', NULL, 1, 'ready')`,
    );
    await deleteAccount(control, user, fixture.clock.now(), SIGNAL);
    expect(await nextErasure(control)).toBe(user);

    // A worker still holds a job: the waiting one is cancelled and the database stays for a later sweep.
    expect(await settleJobs(control, user, 2000, SIGNAL)).toEqual({
      leased: true,
    });
    await control.run(
      sql`UPDATE jobs SET state = 'succeeded' WHERE id = 'leased-job'`,
    );
    expect(await settleJobs(control, user, 2000, SIGNAL)).toEqual({
      leased: false,
    });

    // Each call removes at most LIMIT rows from each table, and the batches end.
    const removal = { userId: user, limit: LIMIT, relay: false };
    const first = await removeUserRows(control, removal, SIGNAL);
    expect(first).toBeGreaterThan(0);
    expect(
      await count(control, `chats WHERE owner_tenant_id = '${user}'`),
    ).toBe(2 + EXTRA_CHATS - LIMIT);
    const batches = 1 + (await drain(control, removal));
    expect(batches).toBeGreaterThanOrEqual(
      Math.ceil((2 + EXTRA_CHATS) / LIMIT),
    );

    for (const table of [
      `chats WHERE owner_tenant_id = '${user}'`,
      `history_runs WHERE tenant_id = '${user}'`,
      `chat_progress WHERE tenant_id = '${user}'`,
      `upload_locks WHERE tenant_id = '${user}'`,
      `tenant_outbox_pending WHERE tenant_id = '${user}'`,
      `jobs WHERE tenant_id = '${user}'`,
      `devices WHERE user_id = '${user}'`,
      `tenants WHERE user_id = '${user}'`,
      `pilot_grants WHERE tenant_id = '${user}' AND consumed_group_id IS NULL`,
      `usage_ledger WHERE tenant_id = '${user}'`,
      `suggestion_dependencies WHERE owner_tenant_id = '${user}'`,
    ])
      expect(await count(control, table)).toBe(0);
    // Windows went with their run; cost rows stay without the user's id; consumed grants stay.
    expect(await count(control, `history_run_windows`)).toBe(1);
    expect(await count(control, `usage_ledger WHERE tenant_id IS NULL`)).toBe(
      2,
    );
    expect(
      await count(control, `pilot_grants WHERE tenant_id = '${user}'`),
    ).toBe(2);
    // Only the cache row citing the user's memory went.
    expect(
      (
        await control.db.selectFrom("suggestion_cache").select("id").execute()
      ).map((row) => row.id),
    ).toEqual(["cites-other"]);
    // Nothing of the other user went.
    expect(
      await count(control, `chats WHERE owner_tenant_id = '${other}'`),
    ).toBe(2);
    expect(
      await count(control, `history_runs WHERE tenant_id = '${other}'`),
    ).toBe(1);
    expect(
      await count(control, `chat_progress WHERE tenant_id = '${other}'`),
    ).toBe(1);
    expect(await count(control, `jobs WHERE tenant_id = '${other}'`)).toBe(1);
    expect(await count(control, `tenants WHERE user_id = '${other}'`)).toBe(1);
    expect(
      await count(control, `tenants WHERE user_id = 'unrelated-tenant'`),
    ).toBe(1);

    expect(await markErased(control, user, 3000, SIGNAL)).toBe(true);
    expect(await nextErasure(control)).toBeNull();
    // A second run is a no-op.
    expect(await removeUserRows(control, removal, SIGNAL)).toBe(0);
    expect(await markErased(control, user, 4000, SIGNAL)).toBe(false);
    expect(
      (
        await control.db
          .selectFrom("user")
          .select("erased_at")
          .where("id", "=", user)
          .executeTakeFirstOrThrow()
      ).erased_at,
    ).toBe(3000);
  } finally {
    await fixture.cleanup();
  }
});

test("with a relay, a device row waits for the relay to confirm its registrations are revoked", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const { control } = fixture;
    const { user } = await seedState(
      fixture.control,
      fixture.devices,
      fixture,
      fixture.clock.now(),
    );
    await deleteAccount(control, user, fixture.clock.now(), SIGNAL);
    const removal = { userId: user, limit: 100, relay: true };
    await drain(control, removal);
    // The devices, and so the erasure, wait for the relay.
    expect(await count(control, `devices WHERE user_id = '${user}'`)).toBe(2);
    expect(await markErased(control, user, 3000, SIGNAL)).toBe(false);
    const ids = (
      await control.db
        .selectFrom("devices")
        .select("id")
        .where("user_id", "=", user)
        .execute()
    ).map((row) => row.id);
    await markPushRevoked(control, ids, 2500, SIGNAL);
    expect(await removeUserRows(control, removal, SIGNAL)).toBe(2);
    expect(await markErased(control, user, 3000, SIGNAL)).toBe(true);
  } finally {
    await fixture.cleanup();
  }
});

const POLICY = { maxAttempts: 5, lockMs: 15 * 60_000 };

test("confirming a deletion takes at most five attempts per window across racing callers, and a run-out lock opens a new window", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const { control } = fixture;
    const [user, other] = fixture.users.map((entry) => entry.userId) as [
      string,
      string,
    ];
    const take = (userId: string, now: number) =>
      takeDeletionAttempt(control, userId, now, POLICY, SIGNAL);
    // Eight callers at once, as from two replicas: exactly five get an attempt.
    const raced = await Promise.all(
      Array.from({ length: 8 }, () => take(user, 1000)),
    );
    expect(raced.filter((attempt) => attempt.kind === "taken")).toHaveLength(5);
    expect(raced.filter((attempt) => attempt.kind === "locked")).toEqual(
      Array.from({ length: 3 }, () => ({
        kind: "locked",
        retryAfterSeconds: 900,
      })),
    );
    // Another user is not slowed, and the wait counts down.
    expect(await take(other, 1000)).toEqual({ kind: "taken" });
    expect(await take(user, 1000 + POLICY.lockMs - 1500)).toEqual({
      kind: "locked",
      retryAfterSeconds: 2,
    });
    // The lock runs out at its time: a new window of five begins.
    const later = 1000 + POLICY.lockMs;
    for (let attempt = 1; attempt <= 5; attempt += 1)
      expect(await take(user, later)).toEqual({ kind: "taken" });
    expect(await take(user, later)).toEqual({
      kind: "locked",
      retryAfterSeconds: 900,
    });
    // Deleting the account resets the count with the tombstone.
    await deleteAccount(control, other, later, SIGNAL);
    expect(
      await control.db
        .selectFrom("user")
        .select(["deletion_failures", "deletion_locked_until"])
        .where("id", "=", other)
        .executeTakeFirstOrThrow(),
    ).toEqual({ deletion_failures: 0, deletion_locked_until: null });
  } finally {
    await fixture.cleanup();
  }
});
