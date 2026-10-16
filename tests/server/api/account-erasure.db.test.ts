import { startAccountErasure } from "@server/api/schedulers/account-erasure";
import type { ControlDb } from "@server/common/control-db/client";
import { deleteAccount } from "@server/common/control-db/queries/account-deletion";
import type { Clock } from "@server/common/platform/clock";
import { createLogger } from "@server/common/platform/logger";
import { createRegistry } from "@server/common/platform/metrics";
import type { TenantDbEraser } from "@server/common/tenant-db/eraser";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { makeDevicesFixture } from "../../support/devices-fixture";

// The account erasure sweep (P3-15) against the control DB with a scripted eraser: it waits for a leased job,
// survives a failing platform and a replica that dies mid-way (the user row is the only state), and ends once.
const SIGNAL = new AbortController().signal;

function sweeper(
  control: ControlDb,
  clock: Clock,
  eraser: TenantDbEraser,
  relay = false,
) {
  const lines: string[] = [];
  const registry = createRegistry();
  const erasure = startAccountErasure({
    db: control,
    eraser,
    clock,
    registry,
    ticks: new EventTarget(),
    signal: new AbortController().signal,
    logger: createLogger({
      service: "api",
      strict: true,
      sink: (line) => lines.push(line),
    }),
    batchSize: 2,
    relay,
    retryMs: 30_000,
  });
  return { erasure, lines, registry };
}

const erasedAt = async (control: ControlDb, userId: string) =>
  (
    await control.db
      .selectFrom("user")
      .select("erased_at")
      .where("id", "=", userId)
      .executeTakeFirstOrThrow()
  ).erased_at;

test("a sweep waits for a leased job, retries a failed erasure after the wait, resumes on another replica and finishes once", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const { control, clock } = fixture;
    const user = fixture.users[0]!.userId;
    const registered = await fixture.devices.register(
      user,
      fixture.sessions[0]![0]!.id,
      { installationId: "installation-0" },
      SIGNAL,
    );
    expect(registered.kind).toBe("registered");
    await control.batch([
      sql`INSERT INTO jobs (id, kind, tenant_id, idempotency_key, priority, max_attempts, run_after, created_at, updated_at, state, lease_owner, lease_expires_at)
        VALUES ('leased-job', 'apply_outbox', ${user}, 'leased-key', 0, 3, 1000, 1000, 1000, 'leased', 'worker', 61000)`,
    ]);
    await deleteAccount(control, user, clock.now(), SIGNAL);

    const erased: string[] = [];
    let failing = true;
    const eraser: TenantDbEraser = {
      erase: (tenantId) => {
        erased.push(tenantId);
        return failing
          ? Promise.reject(new Error("platform unavailable"))
          : Promise.resolve({ kind: "erased" });
      },
    };
    const first = sweeper(control, clock, eraser);
    await first.erasure.sweep();
    // A worker holds a job, so the database is left alone.
    expect(erased).toEqual([]);
    await control.run(
      sql`UPDATE jobs SET state = 'succeeded' WHERE id = 'leased-job'`,
    );
    await first.erasure.sweep();
    expect(erased).toEqual([user]);
    expect(first.lines.join("")).toContain('"event":"account.erasure_failed"');
    // This replica waits before it calls a failing platform again.
    await first.erasure.sweep();
    expect(erased).toEqual([user]);
    // It dies here: nothing but the user row remembers the erasure.
    await first.erasure.stop();

    failing = false;
    const second = sweeper(control, clock, eraser);
    await second.erasure.sweep();
    expect(erased).toEqual([user, user]);
    // Rows go a batch at a time; the sweep that finds none left stamps the user.
    for (let sweep = 0; sweep < 10; sweep += 1) await second.erasure.sweep();
    expect(await erasedAt(control, user)).toBe(clock.now());
    const calls = erased.length;
    await second.erasure.sweep();
    expect(erased).toHaveLength(calls);
    const erasedLines = second.lines.filter((line) =>
      line.includes('"event":"account.erased"'),
    );
    expect(erasedLines).toHaveLength(1);
    expect(second.registry.render()).toContain("accounts_erased_total 1");
    expect(
      await control.db
        .selectFrom("devices")
        .select("id")
        .where("user_id", "=", user)
        .execute(),
    ).toEqual([]);
    await second.erasure.stop();
  } finally {
    await fixture.cleanup();
  }
});

test("with a relay, the sweep leaves the user unfinished until the device's registrations are revoked", async () => {
  const fixture = await makeDevicesFixture();
  try {
    const { control, clock } = fixture;
    const user = fixture.users[0]!.userId;
    await fixture.devices.register(
      user,
      fixture.sessions[0]![0]!.id,
      { installationId: "installation-0" },
      SIGNAL,
    );
    await deleteAccount(control, user, clock.now(), SIGNAL);
    const { erasure } = sweeper(
      control,
      clock,
      { erase: () => Promise.resolve({ kind: "missing" }) },
      true,
    );
    for (let sweep = 0; sweep < 4; sweep += 1) await erasure.sweep();
    expect(await erasedAt(control, user)).toBeNull();
    await control.run(
      sql`UPDATE devices SET push_revoked_at = ${clock.now()} WHERE user_id = ${user}`,
    );
    for (let sweep = 0; sweep < 3; sweep += 1) await erasure.sweep();
    expect(await erasedAt(control, user)).toBe(clock.now());
    await erasure.stop();
  } finally {
    await fixture.cleanup();
  }
});
