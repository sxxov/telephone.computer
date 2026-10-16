import type { ControlDb } from "@server/common/control-db/client";
import { expect } from "bun:test";
import { type } from "arktype";
import type { ApiCluster } from "./api-cluster";
import type { ClusterUser } from "./two-replica-auth";
import type { Assignment, ClusterGroup } from "./two-replica-groups";
import type { LockEvent, LockRace } from "./two-replica-locks";
import type { LoadDriver } from "./two-replica-ops";

const JobLog = type({
  event: "string",
  "jobId?": "string",
  "state?": "string",
});

export type ScenarioState = {
  users: readonly ClusterUser[];
  groups: readonly ClusterGroup[];
  assignments: readonly Assignment[];
  races: readonly LockRace[];
  lockEvents: readonly LockEvent[];
};

async function assertAccounts(control: ControlDb, state: r<ScenarioState>) {
  const users = await control.db
    .selectFrom("user")
    .select(["id", "email", "emailVerified"])
    .execute();
  expect(
    users.map((row) => `${row.id}/${row.email}/${row.emailVerified}`).sort(),
  ).toEqual(state.users.map((user) => `${user.userId}/${user.email}/1`).sort());
  // Each user has exactly one account, at the provider it signed in with: none was created twice
  // or left without its user, and no password account exists.
  const accounts = await control.db
    .selectFrom("account")
    .select(["userId", "providerId", "accountId"])
    .execute();
  expect(
    accounts
      .map((row) => `${row.userId}/${row.providerId}/${row.accountId}`)
      .sort(),
  ).toEqual(
    state.users
      .map((user) => `${user.userId}/${user.provider}/${user.subject}`)
      .sort(),
  );
  const tenants = await control.db
    .selectFrom("tenants")
    .select(["user_id", "state"])
    .execute();
  expect(tenants).toHaveLength(state.users.length);
  expect(tenants.every((tenant) => tenant.state === "ready")).toBe(true);
}

async function assertGroups(
  control: ControlDb,
  state: r<ScenarioState>,
  driver: r<LoadDriver>,
) {
  const groups = await control.db
    .selectFrom("groups")
    .innerJoin("entitlements", "entitlements.group_id", "groups.id")
    .select(["groups.id", "groups.status", "entitlements.active"])
    .execute();
  expect(groups).toHaveLength(state.groups.length);
  expect(groups.every((group) => group.status === "active")).toBe(true);
  expect(groups.every((group) => group.active === 1)).toBe(true);
  const members = await control.db
    .selectFrom("group_members")
    .select(["group_id", "tenant_id", "role"])
    .execute();
  const key = (row: r<{ group_id: string; tenant_id: string; role: string }>) =>
    `${row.group_id}/${row.tenant_id}/${row.role}`;
  expect(members.map(key).sort()).toEqual(
    state.groups
      .flatMap((group) => [
        `${group.groupId}/${group.owner.userId}/owner`,
        ...group.members.map(
          (member) => `${group.groupId}/${member.userId}/member`,
        ),
      ])
      .sort(),
  );
  const invitations = await control.db
    .selectFrom("group_invitations")
    .select(["consumed_at"])
    .execute();
  const consumed = invitations.filter((row) => row.consumed_at !== null);
  expect(consumed).toHaveLength(members.length - state.groups.length);
  expect(invitations.length - consumed.length).toBeLessThanOrEqual(
    driver.counters.get("invite")?.lost ?? 0,
  );
  const assignments = await control.db
    .selectFrom("group_assignments")
    .select(["group_id", "owner_tenant_id", "mode", "chat_key"])
    .execute();
  expect(
    assignments
      .map((row) => `${row.group_id}/${row.owner_tenant_id}/${row.chat_key}`)
      .sort(),
  ).toEqual(
    state.assignments
      .map((row) => `${row.groupId}/${row.user.userId}/${row.chatKey}`)
      .sort(),
  );
  expect(assignments.every((row) => row.mode === "chat")).toBe(true);
}

// Every job reached `succeeded` once: none is left queued or leased by a killed replica, no
// logical job has a second row, and no job logged two successful completions. Signing in queues
// nothing (C126); a tenant is provisioned by one job, enqueued when its user created or joined
// its first group, so each user in a group has exactly one provision_tenant job and no other
// job exists.
async function assertJobs(
  control: ControlDb,
  state: r<ScenarioState>,
  cluster: r<ApiCluster>,
) {
  const jobs = await control.db
    .selectFrom("jobs")
    .select(["id", "kind", "state", "attempt", "tenant_id"])
    .execute();
  expect(jobs.filter((job) => job.state !== "succeeded")).toEqual([]);
  expect(jobs.filter((job) => job.kind !== "provision_tenant")).toEqual([]);
  const grouped = new Set(
    state.groups.flatMap((group) => [
      group.owner.userId,
      ...group.members.map((member) => member.userId),
    ]),
  );
  expect(jobs.map((job) => job.tenant_id).sort()).toEqual([...grouped].sort());
  const completions = new Map<string, number>();
  for (const replica of [...cluster.retired, ...cluster.replicas])
    for (const line of replica.lines) {
      const record = JobLog.assert(JSON.parse(line));
      if (record.event !== "job.complete" || record.state !== "ok") continue;
      const id = record.jobId ?? "";
      completions.set(id, (completions.get(id) ?? 0) + 1);
    }
  expect([...completions.values()].every((count) => count === 1)).toBe(true);
  // A job runs a second time only because a replica died holding its lease: the lease expired and a live
  // replica's reaper requeued it.
  const killedClaims = new Set(
    cluster.retired.flatMap((replica) => [...replica.claimed]),
  );
  const retried = jobs.filter((job) => job.attempt > 1);
  expect(retried.every((job) => killedClaims.has(job.id))).toBe(true);
  return { jobs: jobs.length, retriedJobs: retried.length };
}

// No device was granted a chat's lock while another device's grant was unexpired.
async function assertLocks(control: ControlDb, state: r<ScenarioState>) {
  const byChat = new Map<string, LockEvent[]>();
  for (const event of state.lockEvents) {
    const key = `${event.userId}/${event.chatKey}`;
    byChat.set(key, [...(byChat.get(key) ?? []), event]);
  }
  for (const events of byChat.values()) {
    const grants = events
      .filter((event) => event.kind === "granted")
      .sort((left, right) => left.generation - right.generation);
    for (let index = 1; index < grants.length; index++)
      expect(grants[index]!.at).toBeGreaterThanOrEqual(
        grants[index - 1]!.expiresAt,
      );
  }
  const rows = await control.db
    .selectFrom("upload_locks")
    .select(["tenant_id", "chat_key", "generation", "expires_at"])
    .execute();
  expect(rows).toHaveLength(state.races.length);
  for (const row of rows) {
    const released = state.lockEvents.find(
      (event) =>
        event.userId === row.tenant_id &&
        event.chatKey === row.chat_key &&
        event.kind === "released",
    );
    expect(row.generation).toBe(2);
    expect(row.expires_at).toBe(released?.expiresAt ?? -1);
  }
  const devices = await control.db.selectFrom("devices").select("id").execute();
  expect(devices).toHaveLength(
    new Set(state.races.map((race) => race.user)).size * 2,
  );
}

export async function assertTwoReplicaState(
  control: ControlDb,
  state: r<ScenarioState>,
  driver: r<LoadDriver>,
) {
  await assertAccounts(control, state);
  await assertGroups(control, state, driver);
  await assertLocks(control, state);
  return assertJobs(control, state, driver.cluster);
}
