import {
  InvalidGroupRequest,
  ListMembersResult,
} from "@common/contracts/http/groups";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createFiftyMemberGroup } from "../../support/groups-api";

let api: Awaited<ReturnType<typeof createFiftyMemberGroup>>;
let base: string;

beforeAll(async () => {
  api = await createFiftyMemberGroup();
  base = `/v2/groups/${api.created.groupId}`;
  // Spread the join times so newest first is visible; ties keep id order.
  await Promise.all(
    api.users.slice(0, 30).map((user, index) =>
      api.control.db
        .updateTable("group_members")
        .set({ joined_at: 1000 + index })
        .where("group_id", "=", api.created.groupId)
        .where("tenant_id", "=", user.userId)
        .execute(),
    ),
  );
});

afterAll(async () => {
  await api.cleanup();
});

async function members(userIndex: number, query: string) {
  const response = await api.requests[userIndex]!(`${base}/members${query}`);
  const result = parseResponse(ListMembersResult, await response.json());
  if (result instanceof type.errors || result.kind === "unsupported")
    throw new Error("Invalid members response");
  return { status: response.status, result };
}

/** Every page, following the cursor, as one member reads them. */
async function allPages(userIndex: number, limit: number) {
  const pages = [];
  let cursor: string | null = null;
  do {
    const page = await members(
      userIndex,
      `?limit=${limit}${cursor === null ? "" : `&cursor=${encodeURIComponent(cursor)}`}`,
    );
    if (page.result.kind !== "members") throw new Error(page.result.kind);
    pages.push(page.result);
    cursor = page.result.next;
  } while (cursor !== null);
  return pages;
}

test("members page newest first with roles and readiness, at one access epoch", async () => {
  const pages = await allPages(7, 20);
  expect(pages.map((page) => page.items.length)).toEqual([20, 20, 10]);
  expect(new Set(pages.map((page) => page.accessEpoch)).size).toBe(1);
  const listed = pages.flatMap((page) => page.items);
  const stored = await api.control.db
    .selectFrom("group_members")
    .select(["tenant_id", "joined_at", "role"])
    .where("group_id", "=", api.created.groupId)
    .orderBy("joined_at", "desc")
    .orderBy("tenant_id", "desc")
    .execute();
  expect(listed.map((item) => item.memberTenantId)).toEqual(
    stored.map((row) => row.tenant_id),
  );
  expect(listed[0]!.joinedAt).toBeGreaterThan(listed.at(-1)!.joinedAt);
  expect(listed.find((item) => item.role === "owner")).toEqual({
    memberTenantId: api.users[0]!.userId,
    name: "Synthetic group member",
    role: "owner",
    status: "ready",
    joinedAt: 1000,
  });
  expect(listed.filter((item) => item.role === "member")).toHaveLength(49);

  await api.control.db
    .updateTable("tenants")
    .set({ state: "pending" })
    .where("user_id", "=", api.users[3]!.userId)
    .execute();
  const pending = (await allPages(0, 100))[0]!.items.find(
    (item) => item.memberTenantId === api.users[3]!.userId,
  );
  expect(pending?.status).toBe("provisioning");
});

test("a membership change while paging answers access_changed; the reader starts again", async () => {
  const first = await members(0, "?limit=10");
  if (first.result.kind !== "members" || first.result.next === null)
    throw new Error("Expected a second page");
  const cursor = encodeURIComponent(first.result.next);
  const promoted = await api.requests[0]!(
    `${base}/members/${api.users[5]!.userId}`,
    { role: "admin" },
    "PATCH",
  );
  expect(promoted.status).toBe(200);
  await promoted.arrayBuffer();
  expect(await members(0, `?limit=10&cursor=${cursor}`)).toEqual({
    status: 409,
    result: { kind: "access_changed" },
  });
  const restarted = await members(0, "?limit=10");
  if (restarted.result.kind !== "members") throw new Error("Expected members");
  expect(restarted.result.accessEpoch).toBe(first.result.accessEpoch + 1);
  const again = await members(
    0,
    `?limit=10&cursor=${encodeURIComponent(restarted.result.next!)}`,
  );
  expect(again.status).toBe(200);
});

test("only current members list members", async () => {
  const left = await api.requests[9]!(`${base}/leave`, {});
  expect(left.status).toBe(200);
  await left.arrayBuffer();
  expect(await members(9, "")).toEqual({
    status: 403,
    result: { kind: "not_authorized" },
  });
  const listed = (await allPages(0, 100)).flatMap((page) => page.items);
  expect(listed.map((item) => item.memberTenantId)).not.toContain(
    api.users[9]!.userId,
  );
  const unknown = await api.requests[0]!("/v2/groups/no-such-group/members");
  expect(unknown.status).toBe(403);
  await unknown.arrayBuffer();
  for (const query of [
    "?cursor=not-a-cursor",
    "?cursor=1.2.",
    "?cursor=99999999999999999.1.user",
    "?limit=0",
    "?other=1",
  ]) {
    const response = await api.requests[0]!(`${base}/members${query}`);
    expect(response.status).toBe(400);
    expect(parseResponse(InvalidGroupRequest, await response.json())).toEqual({
      kind: "invalid_request",
    });
  }
});
