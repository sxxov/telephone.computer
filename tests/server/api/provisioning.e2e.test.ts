import {
  CreateGroupResult,
  InviteMembersResult,
  JoinGroupResult,
} from "@common/contracts/http/groups";
import { parseResponse } from "@common/contracts/parse-response";
import { createClient } from "@libsql/client";
import { createLogger } from "@server/common/platform/logger";
import { ProvisionTenantProgress } from "@server/common/jobs/kinds";
import { type } from "arktype";
import { expect, test } from "bun:test";
import { makeProvisioningFixture } from "../../support/provisioning-fixture";
import {
  expectProvisioned,
  expectNoGroupEffects,
  createProvisioningGroup,
  expectProvisionReceipt,
  expectSingleTenantSchema,
} from "../../support/provisioning-assertions";

test.each(["inspect", "create", "mint"] as const)(
  "real API resumes a failed %s step without orphaning a database",
  async (step) => {
    const started = performance.now();
    const fixture = await makeProvisioningFixture();
    try {
      fixture.platform.fake.failNext(step);
      const api = await fixture.start();
      const request = await fixture.signIn(api.newSession);
      const created = await createProvisioningGroup(request, "provision-once");
      expect(created.status).toBe("provisioning");
      await api.wait((records) =>
        records.some((record) => record.event === "job.fail"),
      );
      const job = await fixture.control.db
        .selectFrom("jobs")
        .selectAll()
        .where("kind", "=", "provision_tenant")
        .executeTakeFirstOrThrow();
      expect(job.state).toBe("queued");
      expect(JSON.stringify(JSON.parse(job.progress))).not.toContain(
        "synthetic-token-",
      );
      api.tick(job.run_after);
      await api.wait((records) =>
        records.some(
          (record) =>
            record.event === "job.complete" && record.jobId === job.id,
        ),
      );
      await expectProvisioned(
        fixture.control,
        fixture.users[0]!.userId,
        created.groupId,
      );
      expect(fixture.platform.fake.createdCount).toBe(1);
      expect(fixture.platform.fake.databases.size).toBe(1);
      await expectSingleTenantSchema(fixture.file, fixture.users[0]!.userId);
      await expectProvisionReceipt(fixture.control, job.id);
      expect(api.lines.join("")).not.toContain("synthetic-token-");
      expect(api.lines.join("")).not.toContain("synthetic-management-token");
      const replay = await request("/v2/groups", {
        operationId: "provision-once",
        name: "Synthetic provisioning group",
      });
      const replayed = parseResponse(CreateGroupResult, await replay.json());
      expect(replayed instanceof type.errors).toBe(false);
      if (replayed instanceof type.errors)
        throw new Error("Invalid replay response");
      expect(replayed.kind).toBe("existing");
      expect(
        await fixture.control.db
          .selectFrom("jobs")
          .select("id")
          .where("kind", "=", "provision_tenant")
          .execute(),
      ).toHaveLength(1);
      createLogger({ service: "test", strict: true }).info(
        "tenant.provision_completed",
        { count: 1, durationMs: performance.now() - started },
      );
    } finally {
      await fixture.cleanup();
    }
  },
);

test("a full queue rejects paid creation atomically, then accepts the same operation", async () => {
  const fixture = await makeProvisioningFixture(1);
  const signal = AbortSignal.timeout(5000);
  try {
    // A queued job fills the one-job queue. It runs an hour after the API's clock, which
    // never gets there in this test, so only the fixture claims it, by setting its own clock.
    const blockerRunsAt = 1000 + 3_600_000;
    await fixture.jobs.enqueue(
      {
        kind: "embed_backfill",
        idempotencyKey: "capacity-blocker",
        priority: 0,
        runAfter: blockerRunsAt,
        payload: { tenantId: fixture.users[0]!.userId, model: "embed-model" },
      },
      signal,
    );
    const api = await fixture.start();
    const request = await fixture.signIn(api.newSession);
    const input = {
      operationId: "capacity-create",
      name: "Synthetic capacity group",
    };
    const rejected = await request("/v2/groups", input);
    expect(parseResponse(CreateGroupResult, await rejected.json())).toEqual({
      kind: "capacity_exhausted",
    });
    expect(rejected.status).toBe(503);
    expect(rejected.headers.get("Retry-After")).toBe("1");
    await expectNoGroupEffects(fixture.control);
    expect(fixture.platform.fake.createdCount).toBe(0);
    fixture.clock.set(blockerRunsAt);
    const blocker = await fixture.jobs.claim(
      { owner: "fixture-capacity", kinds: ["embed_backfill"], leaseMs: 100 },
      signal,
    );
    if (blocker === null) throw new Error("Expected capacity blocker");
    await fixture.jobs.complete(
      {
        jobId: blocker.id,
        owner: "fixture-capacity",
        leaseGeneration: blocker.lease_generation,
        resultSummary: {},
      },
      signal,
    );
    const accepted = await request("/v2/groups", input);
    const created = parseResponse(CreateGroupResult, await accepted.json());
    expect(accepted.status).toBe(201);
    if (created instanceof type.errors || created.kind !== "created")
      throw new Error("Expected retry creation");
    await api.wait((records) =>
      records.some((record) => record.event === "job.complete"),
    );
    await expectProvisioned(
      fixture.control,
      fixture.users[0]!.userId,
      created.groupId,
    );
  } finally {
    await fixture.cleanup();
  }
});

test.each(["paused", "expired", "revoked", "owner_removed"] as const)(
  "late provisioning never reactivates a %s group",
  async (state) => {
    const fixture = await makeProvisioningFixture();
    try {
      const held = fixture.platform.fake.holdCreate();
      const api = await fixture.start();
      const request = await fixture.signIn(api.newSession);
      const created = await createProvisioningGroup(request, "late-create");
      await held;
      await fixture.control.withWriteRetry(() => {
        if (state === "revoked")
          return fixture.control.run(
            fixture.control.db
              .updateTable("entitlements")
              .set({ active: 0 })
              .where("group_id", "=", created.groupId),
          );
        if (state === "owner_removed")
          return fixture.control.run(
            fixture.control.db
              .deleteFrom("group_members")
              .where("group_id", "=", created.groupId),
          );
        return fixture.control.run(
          fixture.control.db
            .updateTable("groups")
            .set({ status: state })
            .where("id", "=", created.groupId),
        );
      }, AbortSignal.timeout(5000));
      fixture.platform.fake.releaseCreate();
      await api.wait((records) =>
        records.some((record) => record.event === "job.complete"),
      );
      expect(
        (
          await fixture.control.db
            .selectFrom("tenants")
            .select("state")
            .executeTakeFirstOrThrow()
        ).state,
      ).toBe("ready");
      const group = await fixture.control.db
        .selectFrom("groups")
        .select("status")
        .where("id", "=", created.groupId)
        .executeTakeFirstOrThrow();
      expect(group.status).toBe(
        state === "paused" || state === "expired" ? state : "provisioning",
      );
    } finally {
      await fixture.cleanup();
    }
  },
);

test.each(["synthetic-group", "foreign-group"])(
  "an undispatched pre-existing database in %s is never adopted or deleted",
  async (group) => {
    const fixture = await makeProvisioningFixture();
    try {
      const name = `t-${fixture.users[0]!.userId.replaceAll("-", "")}`;
      fixture.platform.fake.foreign(name, group);
      const api = await fixture.start();
      const request = await fixture.signIn(api.newSession);
      const created = await createProvisioningGroup(
        request,
        "collision-create",
      );
      await api.wait((records) =>
        records.some((record) => record.event === "job.fail"),
      );
      const job = await fixture.control.db
        .selectFrom("jobs")
        .select(["state", "progress"])
        .where("kind", "=", "provision_tenant")
        .executeTakeFirstOrThrow();
      expect(job.state).toBe("failed_final");
      expect(JSON.parse(job.progress)).toEqual({});
      expect(fixture.platform.fake.databases.get(name)?.id).toBe("foreign-db");
      expect(fixture.platform.fake.createdCount).toBe(0);
      expect(
        fixture.platform.fake.requests.some(
          (request) => request.step === "delete",
        ),
      ).toBe(false);
      expect(
        (
          await fixture.control.db
            .selectFrom("groups")
            .select("status")
            .where("id", "=", created.groupId)
            .executeTakeFirstOrThrow()
        ).status,
      ).toBe("provisioning");
    } finally {
      await fixture.cleanup();
    }
  },
);

test("two replicas recover a killed create before its checkpoint by adopting exactly one database", async () => {
  const fixture = await makeProvisioningFixture();
  try {
    const held = fixture.platform.fake.holdCreate();
    const first = await fixture.start();
    const peer = await fixture.start();
    const request = await fixture.signIn(first.newSession);
    const created = await createProvisioningGroup(request, "crash-create");
    const name = await held;
    const job = await fixture.control.db
      .selectFrom("jobs")
      .selectAll()
      .where("kind", "=", "provision_tenant")
      .executeTakeFirstOrThrow();
    expect(JSON.parse(job.progress)).toEqual({ createDispatched: true });
    const claimedByFirst = first.lines.some((line) => {
      const event = type({ event: "string", "jobId?": "string" }).assert(
        JSON.parse(line),
      );
      return event.event === "job.claim" && event.jobId === job.id;
    });
    const killed = claimedByFirst ? first : peer;
    const survivor = claimedByFirst ? peer : first;
    expect((await killed.stop(true)).code).toBe(137);
    fixture.platform.fake.releaseCreate();
    const restarted = await fixture.start(2000);
    await restarted.wait((records) =>
      records.some((record) => record.event === "job.reap"),
    );
    restarted.tick(2001);
    survivor.tick(2001);
    await Promise.race([
      restarted.wait((records) =>
        records.some(
          (record) =>
            record.event === "job.complete" && record.jobId === job.id,
        ),
      ),
      survivor.wait((records) =>
        records.some(
          (record) =>
            record.event === "job.complete" && record.jobId === job.id,
        ),
      ),
    ]);
    expect(fixture.platform.fake.createdCount).toBe(1);
    expect([...fixture.platform.fake.databases.keys()]).toEqual([name]);
    const complete = await fixture.control.db
      .selectFrom("jobs")
      .select(["progress", "state"])
      .where("id", "=", job.id)
      .executeTakeFirstOrThrow();
    expect(complete.state).toBe("succeeded");
    expect(JSON.parse(complete.progress)).toMatchObject({
      database: { name },
      schemaVersion: 1,
    });
    expect(
      (
        await fixture.control.db
          .selectFrom("groups")
          .select("status")
          .where("id", "=", created.groupId)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe("active");
  } finally {
    await fixture.cleanup();
  }
});

test("member provisioning does not pause an already active owner group", async () => {
  const fixture = await makeProvisioningFixture();
  try {
    const api = await fixture.start();
    const owner = await fixture.signIn(api.newSession);
    const member = await fixture.signIn(api.newSession, 1);
    const created = await createProvisioningGroup(owner, "owner-ready");
    await api.wait((records) =>
      records.some((record) => record.event === "job.complete"),
    );
    const invitation = await owner(
      `/v2/groups/${created.groupId}/invitations`,
      { emails: [fixture.users[1]!.email], role: "member" },
    );
    const invited = parseResponse(InviteMembersResult, await invitation.json());
    if (invited instanceof type.errors || invited.kind !== "invited")
      throw new Error("Expected invitation");
    const held = fixture.platform.fake.holdCreate();
    const joinedResponse = await member(
      `/v2/groups/invitations/${invited.invitations[0]!.invitationId}/accept`,
      {},
    );
    const joined = parseResponse(JoinGroupResult, await joinedResponse.json());
    expect(joined instanceof type.errors).toBe(false);
    await held;
    expect(
      (
        await fixture.control.db
          .selectFrom("groups")
          .select("status")
          .where("id", "=", created.groupId)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe("active");
    expect(
      (
        await fixture.control.db
          .selectFrom("tenants")
          .select("state")
          .where("user_id", "=", fixture.users[1]!.userId)
          .executeTakeFirstOrThrow()
      ).state,
    ).toBe("pending");
    fixture.platform.fake.releaseCreate();
    await api.wait(
      (records) =>
        records.filter((record) => record.event === "job.complete").length ===
        2,
    );
    expect(fixture.platform.fake.databases.size).toBe(2);
  } finally {
    await fixture.cleanup();
  }
});

test("a terminal provisioning job is replaced through group replay without a second database", async () => {
  const fixture = await makeProvisioningFixture(100, 1);
  try {
    fixture.platform.fake.failNext("mint");
    const api = await fixture.start();
    const request = await fixture.signIn(api.newSession);
    const input = {
      operationId: "terminal-create",
      name: "Synthetic terminal retry",
    };
    const response = await request("/v2/groups", input);
    const created = parseResponse(CreateGroupResult, await response.json());
    if (created instanceof type.errors || created.kind !== "created")
      throw new Error("Expected group creation");
    await api.wait((records) =>
      records.some((record) => record.event === "job.fail"),
    );
    const failed = await fixture.control.db
      .selectFrom("jobs")
      .selectAll()
      .where("kind", "=", "provision_tenant")
      .executeTakeFirstOrThrow();
    expect(failed.state).toBe("failed_final");
    expect(JSON.parse(failed.progress)).toMatchObject({
      createDispatched: true,
      database: { name: `t-${fixture.users[0]!.userId.replaceAll("-", "")}` },
    });
    const replay = await request("/v2/groups", input);
    const existing = parseResponse(CreateGroupResult, await replay.json());
    expect(existing instanceof type.errors).toBe(false);
    if (existing instanceof type.errors)
      throw new Error("Invalid terminal replay response");
    expect(existing.kind).toBe("existing");
    await api.wait((records) =>
      records.some((record) => record.event === "job.complete"),
    );
    await expectProvisioned(
      fixture.control,
      fixture.users[0]!.userId,
      created.groupId,
    );
    expect(fixture.platform.fake.createdCount).toBe(1);
    expect(fixture.platform.fake.databases.size).toBe(1);
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select("state")
        .where("kind", "=", "provision_tenant")
        .orderBy("id")
        .execute(),
    ).toEqual([{ state: "failed_final" }, { state: "succeeded" }]);
  } finally {
    await fixture.cleanup();
  }
});

test("a lost provisioning lease cannot publish routing or activate the group", async () => {
  const fixture = await makeProvisioningFixture();
  try {
    const held = fixture.platform.fake.holdCreate();
    const api = await fixture.start();
    const request = await fixture.signIn(api.newSession);
    const created = await createProvisioningGroup(request, "lost-create");
    await held;
    await fixture.jobs.reap(1100, AbortSignal.timeout(5000));
    fixture.platform.fake.releaseCreate();
    await api.wait((records) =>
      records.some((record) => record.event === "job.control_handler_failed"),
    );
    expect(
      await fixture.control.db
        .selectFrom("tenants")
        .select(["state", "db_host", "schema_version"])
        .executeTakeFirstOrThrow(),
    ).toEqual({ state: "pending", db_host: null, schema_version: null });
    expect(
      (
        await fixture.control.db
          .selectFrom("groups")
          .select("status")
          .where("id", "=", created.groupId)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe("provisioning");
    expect(
      await fixture.control.db
        .selectFrom("jobs")
        .select(["state", "lease_generation"])
        .where("kind", "=", "provision_tenant")
        .executeTakeFirstOrThrow(),
    ).toEqual({ state: "queued", lease_generation: 1 });
  } finally {
    await fixture.cleanup();
  }
});

test("a failed schema batch rolls back its receipt, then restart resumes the recorded external database", async () => {
  const fixture = await makeProvisioningFixture();
  try {
    const first = await fixture.start(1000, true);
    const request = await fixture.signIn(first.newSession);
    const created = await createProvisioningGroup(request, "migration-failure");
    await first.wait((records) =>
      records.some((record) => record.event === "job.fail"),
    );
    const job = await fixture.control.db
      .selectFrom("jobs")
      .selectAll()
      .where("kind", "=", "provision_tenant")
      .executeTakeFirstOrThrow();
    expect(job.state).toBe("queued");
    const progress = ProvisionTenantProgress.assert(JSON.parse(job.progress));
    expect(progress.createDispatched).toBe(true);
    expect(progress.database?.name).toBe(
      `t-${fixture.users[0]!.userId.replaceAll("-", "")}`,
    );
    expect(progress.schemaVersion).toBeUndefined();
    const native = createClient(
      await fixture.file.resolve(fixture.users[0]!.userId, "read"),
    );
    try {
      expect(
        (
          await native.execute(
            "SELECT name FROM sqlite_master WHERE name IN ('schema_migrations', 'memories')",
          )
        ).rows,
      ).toHaveLength(0);
    } finally {
      native.close();
    }
    expect((await first.stop(true)).code).toBe(137);
    const restarted = await fixture.start(2000);
    await restarted.wait((records) =>
      records.some(
        (record) => record.event === "job.complete" && record.jobId === job.id,
      ),
    );
    await expectProvisioned(
      fixture.control,
      fixture.users[0]!.userId,
      created.groupId,
    );
    await expectProvisionReceipt(fixture.control, job.id);
    await expectSingleTenantSchema(fixture.file, fixture.users[0]!.userId);
    expect(fixture.platform.fake.createdCount).toBe(1);
    expect(fixture.platform.fake.databases.size).toBe(1);
  } finally {
    await fixture.cleanup();
  }
});

test("a recorded dispatch never authorizes adopting a database in a foreign group", async () => {
  const fixture = await makeProvisioningFixture();
  try {
    const held = fixture.platform.fake.holdCreate();
    const first = await fixture.start();
    const request = await fixture.signIn(first.newSession);
    const created = await createProvisioningGroup(
      request,
      "dispatched-collision",
    );
    const name = await held;
    expect((await first.stop(true)).code).toBe(137);
    fixture.platform.fake.foreign(name, "foreign-group");
    fixture.platform.fake.releaseCreate();
    const restarted = await fixture.start(2000);
    await restarted.wait((records) =>
      records.some((record) => record.event === "job.reap"),
    );
    restarted.tick(2001);
    await restarted.wait((records) =>
      records.some((record) => record.event === "job.fail"),
    );
    expect(
      (
        await fixture.control.db
          .selectFrom("jobs")
          .select("state")
          .where("kind", "=", "provision_tenant")
          .executeTakeFirstOrThrow()
      ).state,
    ).toBe("failed_final");
    expect(fixture.platform.fake.databases.get(name)?.group).toBe(
      "foreign-group",
    );
    expect(
      fixture.platform.fake.requests.some(
        (request) => request.step === "delete",
      ),
    ).toBe(false);
    expect(
      (
        await fixture.control.db
          .selectFrom("groups")
          .select("status")
          .where("id", "=", created.groupId)
          .executeTakeFirstOrThrow()
      ).status,
    ).toBe("provisioning");
  } finally {
    await fixture.cleanup();
  }
});

test("a file schema receipt cannot skip migration of a newly provisioned hosted database", async () => {
  const fixture = await makeProvisioningFixture();
  const signal = AbortSignal.timeout(5000);
  try {
    const tenantId = fixture.users[0]!.userId;
    await fixture.control.withWriteRetry(
      () =>
        fixture.control.run(
          fixture.control.db.insertInto("tenants").values({
            user_id: tenantId,
            db_name: `t-${tenantId.replaceAll("-", "")}`,
            db_host: null,
            schema_version: null,
            state: "pending",
          }),
        ),
      signal,
    );
    await fixture.jobs.enqueue(
      {
        kind: "provision_tenant",
        tenantId,
        idempotencyKey: `provision:${tenantId}`,
        priority: 0,
        payload: { tenantId },
      },
      signal,
    );
    const job = await fixture.jobs.claim(
      { owner: "file-era-owner", kinds: ["provision_tenant"], leaseMs: 100 },
      signal,
    );
    if (job === null) throw new Error("Expected file-era provisioning lease");
    const lease = {
      jobId: job.id,
      owner: "file-era-owner",
      leaseGeneration: job.lease_generation,
    };
    expect(
      await fixture.jobs.checkpoint(
        { ...lease, progress: { schemaVersion: 1 } },
        signal,
      ),
    ).toEqual({ kind: "ok" });
    expect(
      await fixture.jobs.release({ ...lease, retryAfterMs: 1000 }, signal),
    ).toEqual({ kind: "ok" });
    const api = await fixture.start();
    const request = await fixture.signIn(api.newSession);
    const created = await createProvisioningGroup(request, "file-to-hosted");
    expect(created.status).toBe("provisioning");
    expect(fixture.platform.fake.createdCount).toBe(0);
    api.tick(2000);
    await api.wait((records) =>
      records.some(
        (record) => record.event === "job.complete" && record.jobId === job.id,
      ),
    );
    await expectProvisioned(fixture.control, tenantId, created.groupId);
    await expectProvisionReceipt(fixture.control, job.id);
    await expectSingleTenantSchema(fixture.file, tenantId);
    expect(fixture.platform.fake.createdCount).toBe(1);
    expect(fixture.platform.fake.databases.size).toBe(1);
  } finally {
    await fixture.cleanup();
  }
});
