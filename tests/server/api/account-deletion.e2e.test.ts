import {
  DeleteAccountResult,
  InvalidAccountRequest,
} from "@common/contracts/http/account";
import { RegisterDeviceResult } from "@common/contracts/http/devices";
import { ChangesResult } from "@common/contracts/http/changes";
import {
  ListGroupsResult,
  ListMembersResult,
} from "@common/contracts/http/groups";
import { Me } from "@common/contracts/http/me";
import { OwnerMemoriesResult } from "@common/contracts/http/memories";
import { parseResponse } from "@common/contracts/parse-response";
import type { ControlDb } from "@server/common/control-db/client";
import { deleteAccount } from "@server/common/control-db/queries/account-deletion";
import { EMBEDDING_DIMS } from "@server/common/llm/tasks";
import { tenantDbFile } from "@server/common/tenant-db/provider";
import { type, type Type } from "arktype";
import { expect, test } from "bun:test";
import { sql } from "kysely";
import { existsSync } from "node:fs";
import { confirmationBody } from "../../support/fake-provider";
import { groupUser } from "../../support/groups-fixture";
import { chatHistory, seedHistory } from "../../support/memory-history";
import { openFileTenants } from "../../support/owner-memories";
import { fakeMachines, startWorkerApi } from "../../support/worker-api";

// Account deletion through the real API (P3-15): a user with 2 devices, 2 owned groups (one with another
// member), a membership in another user's group and 200 memories confirms with a fresh token of their
// provider account (P3-16). Their sessions end, a new sign-in with that account starts an empty user, the groups
// are disposed, the tenant database is gone, and everyone else's groups, members and memories are untouched;
// a second run changes nothing.
const MEMORIES = 200;
const OTHER_MEMORIES = 50;

type Api = Awaited<ReturnType<typeof startWorkerApi>>;
type Session = Awaited<ReturnType<Api["session"]>>;

async function answer<S extends Type>(
  response: Response,
  schema: S,
  status: number,
): Promise<S["infer"]> {
  expect(response.status).toBe(status);
  const body = parseResponse(schema, await response.json()) as unknown;
  if (body instanceof type.errors) throw new Error("Invalid account response");
  return body as S["infer"];
}

async function register(session: Session, installationId: string) {
  const result = await answer(
    await session("/v2/devices", { installationId }),
    RegisterDeviceResult,
    201,
  );
  if (result.kind !== "registered") throw new Error(result.kind);
}

async function memoryCount(session: Session, chatKey: string) {
  const page = await answer(
    await session(`/v2/memories?chatKey=${chatKey}&limit=100`),
    OwnerMemoriesResult,
    200,
  );
  if (page.kind !== "memories") throw new Error(page.kind);
  let count = page.items.length;
  let next = page.next;
  while (next !== null) {
    const more = await answer(
      await session(
        `/v2/memories?chatKey=${chatKey}&limit=100&cursor=${encodeURIComponent(next)}`,
      ),
      OwnerMemoriesResult,
      200,
    );
    if (more.kind !== "memories") throw new Error(more.kind);
    count += more.items.length;
    next = more.next;
  }
  return count;
}

/** Memories for the deleted user (0) and for user 2, and the deleted user's second group and joined group. */
async function seedState(
  control: ControlDb,
  tenantsRoot: string,
  ids: r<{
    users: readonly { userId: string }[];
    chatKey: string;
    otherGroupId: string;
  }>,
) {
  const [user, , other] = ids.users.map((entry) => entry.userId) as [
    string,
    string,
    string,
  ];
  const tenants = await openFileTenants(tenantsRoot, EMBEDDING_DIMS);
  try {
    for (const [tenantId, prefix, count] of [
      [user, "mine", MEMORIES],
      [other, "theirs", OTHER_MEMORIES],
    ] as const)
      await tenants.write(tenantId, (_db, client) =>
        seedHistory(client, {
          memories: chatHistory(prefix, ids.chatKey, count),
          supersessions: [],
          invalidations: [],
        }),
      );
  } finally {
    await tenants.close();
  }
  await control.batch([
    sql`INSERT INTO groups (id, owner_tenant_id, status, name, created_at)
      VALUES ('second-group', ${user}, 'active', 'Second group', 1000)`,
    sql`INSERT INTO group_members (group_id, tenant_id, role, joined_at)
      VALUES ('second-group', ${user}, 'owner', 1000), (${ids.otherGroupId}, ${user}, 'member', 1000)`,
    sql`INSERT INTO pilot_grants (id, tenant_id, issued_at, consumed_group_id)
      VALUES ('second-grant', ${user}, 1000, 'second-group')`,
    sql`INSERT INTO entitlements (group_id, grant_id, active, activated_at)
      VALUES ('second-group', 'second-grant', 1, 1000)`,
    sql`INSERT INTO group_assignments (id, group_id, owner_tenant_id, mode, chat_key, created_at)
      VALUES ('joined-assignment', ${ids.otherGroupId}, ${user}, 'chat', ${ids.chatKey}, 1000)`,
  ]);
  return { user, other };
}

async function userRow(control: ControlDb, userId: string) {
  return control.db
    .selectFrom("user")
    .select(["email", "name", "deleted_at", "erased_at"])
    .where("id", "=", userId)
    .executeTakeFirstOrThrow();
}

async function disposedAt(control: ControlDb, groupId: string) {
  return (
    await control.db
      .selectFrom("groups")
      .select("disposed_at")
      .where("id", "=", groupId)
      .executeTakeFirstOrThrow()
  ).disposed_at;
}

test("a confirmed account deletion signs the user out everywhere and erases their data, and leaves everyone else's", async () => {
  const api = await startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 60_000,
  });
  try {
    const { user, other } = await seedState(api.control, api.tenantsRoot, {
      users: api.users,
      chatKey: api.chatKeys[0]!,
      otherGroupId: api.otherGroupId,
    });
    const [phone, tablet, member, outsider] = await Promise.all([
      api.session(0),
      api.session(0),
      api.session(1),
      api.session(2),
    ]);
    await register(phone, "installation-phone");
    await register(tablet, "installation-tablet");
    expect(await memoryCount(phone, api.chatKeys[0]!)).toBe(MEMORIES);
    expect(await memoryCount(outsider, api.chatKeys[0]!)).toBe(OTHER_MEMORIES);
    const memberFeed = await answer(
      await member("/v2/changes"),
      ChangesResult,
      200,
    );
    if (memberFeed.kind !== "reset") throw new Error(memberFeed.kind);
    const outsiderFeed = await answer(
      await outsider("/v2/changes"),
      ChangesResult,
      200,
    );
    if (outsiderFeed.kind !== "reset") throw new Error(outsiderFeed.kind);

    // A token of another user's account, one issued six minutes ago, a nonce a refused attempt already used,
    // another provider's account and a malformed request change nothing.
    const mine = groupUser(api.users[0]!.email);
    const refused = { kind: "confirmation_refused" } as const;
    const theirs = await confirmationBody(groupUser(api.users[1]!.email));
    expect(
      await answer(
        await phone("/v2/me", theirs, "DELETE"),
        DeleteAccountResult,
        403,
      ),
    ).toEqual(refused);
    // The same token is the member's own, but its nonce went with the first attempt.
    expect(
      await answer(
        await member("/v2/me", theirs, "DELETE"),
        DeleteAccountResult,
        403,
      ),
    ).toEqual(refused);
    const stale = await confirmationBody(mine, {
      issuedAtMs: Date.now() - 6 * 60_000,
    });
    expect(
      await answer(
        await phone("/v2/me", stale, "DELETE"),
        DeleteAccountResult,
        403,
      ),
    ).toEqual(refused);
    // The same subject string at the other provider is not the account the user signed in with.
    expect(
      await answer(
        await phone(
          "/v2/me",
          await confirmationBody({ ...mine, provider: "apple" }),
          "DELETE",
        ),
        DeleteAccountResult,
        403,
      ),
    ).toEqual(refused);
    expect(
      await answer(
        await phone("/v2/me", { provider: "google", idToken: "" }, "DELETE"),
        InvalidAccountRequest,
        400,
      ),
    ).toEqual({ kind: "invalid_request" });
    expect((await phone("/v2/me")).status).toBe(200);
    expect((await member("/v2/me")).status).toBe(200);
    expect((await userRow(api.control, user)).deleted_at).toBeNull();

    expect(
      await answer(
        await phone("/v2/me", await confirmationBody(mine), "DELETE"),
        DeleteAccountResult,
        200,
      ),
    ).toEqual({ kind: "deleted" });

    // Every device and session of the user is signed out. Their provider account is gone, so signing in with it
    // again starts a new, empty user rather than reaching the tombstone.
    for (const session of [phone, tablet])
      expect((await session("/v2/me")).status).toBe(401);
    const again = await api.session(0);
    const returned = await answer(await again("/v2/me"), Me, 200);
    expect(returned.userId === user).toBe(false);
    // The tombstone keeps the id and holds no name or email.
    expect(await userRow(api.control, user)).toMatchObject({
      email: `deleted:${user}`,
      name: "",
      deleted_at: 1000,
    });

    // The sweep erases the tenant database and the control rows; the reaper disposes of the owned groups.
    await api.until(
      async () => (await userRow(api.control, user)).erased_at !== null,
    );
    expect(existsSync(tenantDbFile(api.tenantsRoot, user))).toBe(false);
    expect(existsSync(tenantDbFile(api.tenantsRoot, other))).toBe(true);
    await api.until(
      async () =>
        (await disposedAt(api.control, api.groupId)) !== null &&
        (await disposedAt(api.control, "second-group")) !== null,
    );
    for (const table of ["chats", "tenants", "devices"] as const) {
      const rows = await api.control.db
        .selectFrom(table)
        .select(sql<number>`count(*)`.as("count"))
        .where(table === "chats" ? "owner_tenant_id" : "user_id", "=", user)
        .executeTakeFirstOrThrow();
      expect(rows.count).toBe(0);
    }

    // The other members' groups, memberships and memories are untouched.
    const listed = await answer(
      await member("/v2/groups"),
      ListGroupsResult,
      200,
    );
    expect(listed.items.map((item) => item.groupId)).not.toContain(api.groupId);
    const joined = await answer(
      await outsider(`/v2/groups/${api.otherGroupId}/members`),
      ListMembersResult,
      200,
    );
    if (joined.kind !== "members") throw new Error(joined.kind);
    expect(joined.items.map((item) => item.memberTenantId)).toEqual([other]);
    expect(
      await outsider("/v2/groups").then((response) =>
        answer(response, ListGroupsResult, 200),
      ),
    ).toMatchObject({ items: [{ groupId: api.otherGroupId }] });
    expect(await memoryCount(outsider, api.chatKeys[0]!)).toBe(OTHER_MEMORIES);
    // Each member who stayed reads the change; neither keeps stale entries for the deleted user.
    expect(
      await answer(
        await member(`/v2/changes?after=${memberFeed.cursor}`),
        ChangesResult,
        200,
      ),
    ).toMatchObject({
      kind: "changes",
      items: [
        { kind: "group_members", groupId: api.groupId },
        { kind: "group_chats", groupId: api.groupId },
      ],
    });
    expect(
      await answer(
        await outsider(`/v2/changes?after=${outsiderFeed.cursor}`),
        ChangesResult,
        200,
      ),
    ).toMatchObject({
      kind: "changes",
      items: [
        { kind: "group_members", groupId: api.otherGroupId },
        { kind: "group_chats", groupId: api.otherGroupId },
      ],
    });

    // A second run changes nothing: the old session is signed out, the query repeats as `existing`,
    // and the erasure finished once.
    expect(
      await answer(
        await phone("/v2/me", await confirmationBody(mine), "DELETE"),
        // A signed-out request answers `unauthenticated`.
        type({ kind: "'unauthenticated'" }),
        401,
      ),
    ).toEqual({ kind: "unauthenticated" });
    expect(
      await deleteAccount(
        api.control,
        user,
        api.clock.now(),
        new AbortController().signal,
      ),
    ).toEqual({ kind: "existing" });
    const events = api.lines.map(
      (line) => JSON.parse(line) as Record<string, unknown>,
    );
    expect(
      events.filter((line) => line.event === "account.erased"),
    ).toHaveLength(1);
    // No log line names the user's address.
    expect(api.lines.join("")).not.toContain(api.users[0]!.email);
  } finally {
    await api.cleanup();
  }
}, 60_000);

test("five refused confirmations lock deletion for fifteen minutes, even for the right token, and then it works", async () => {
  const api = await startWorkerApi({
    machines: fakeMachines,
    workerLeaseMs: 60_000,
    deviceConnectTimeoutMs: 60_000,
  });
  try {
    const phone = await api.session(0);
    const user = api.users[0]!.userId;
    // A fresh token each time: another user's account is refused, the user's own is the right one.
    const wrong = async () =>
      phone(
        "/v2/me",
        await confirmationBody(groupUser(api.users[1]!.email)),
        "DELETE",
      );
    for (let attempt = 1; attempt <= 5; attempt += 1)
      expect(await answer(await wrong(), DeleteAccountResult, 403)).toEqual({
        kind: "confirmation_refused",
      });
    // The sixth is refused whatever it carries, with the wait in the body and in Retry-After.
    const right = async () =>
      phone(
        "/v2/me",
        await confirmationBody(groupUser(api.users[0]!.email)),
        "DELETE",
      );
    const locked = await right();
    expect(locked.headers.get("Retry-After")).toBe("900");
    expect(await answer(locked, DeleteAccountResult, 429)).toEqual({
      kind: "too_many_attempts",
      retryAfterSeconds: 900,
    });
    expect(await answer(await wrong(), DeleteAccountResult, 429)).toMatchObject(
      { kind: "too_many_attempts" },
    );
    expect((await phone("/v2/me")).status).toBe(200);
    expect((await userRow(api.control, user)).deleted_at).toBeNull();
    // One second short of the window, still locked; at its end the right token deletes the account.
    api.clock.advance(15 * 60_000 - 1000);
    expect(await answer(await right(), DeleteAccountResult, 429)).toEqual({
      kind: "too_many_attempts",
      retryAfterSeconds: 1,
    });
    api.clock.advance(1000);
    expect(await answer(await right(), DeleteAccountResult, 200)).toEqual({
      kind: "deleted",
    });
    expect((await phone("/v2/me")).status).toBe(401);
  } finally {
    await api.cleanup();
  }
}, 60_000);
