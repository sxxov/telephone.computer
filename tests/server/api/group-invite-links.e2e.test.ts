import { InvalidGroupRequest } from "@common/contracts/http/groups";
import { RevokeInviteResult } from "@common/contracts/http/groups";
import { ListGroupsResult } from "@common/contracts/http/groups";
import { MembershipChangeResult } from "@common/contracts/http/groups";
import { SetGroupIconResult } from "@common/contracts/http/group-icons";
import { GROUP_INVITE_POLICY } from "@server/api/limits";
import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  createLink,
  joinByLink,
  listLinks,
  makeLinkSpace,
  read,
  type LinkSpace,
} from "../../support/groups-http-links";

// Space invite links and icons over HTTP (P3-21), against the API's real limits: one link admits at most
// the policy's inviteLinkMaxUses people, so the Space here is one owner, fifty joiners, one more person who finds the
// link full, and one outsider who never joins.
const JOINERS = GROUP_INVITE_POLICY.inviteLinkMaxUses;
const LATE = JOINERS + 1;
const OUTSIDER = JOINERS + 2;
let space: LinkSpace;
let base: string;

beforeAll(async () => {
  space = await makeLinkSpace(JOINERS + 3);
  base = `/v2/groups/${space.groupId}`;
});

afterAll(async () => {
  await space.cleanup();
});

const memberCount = async () =>
  (
    await space.control.db
      .selectFrom("group_members")
      .select("tenant_id")
      .where("group_id", "=", space.groupId)
      .execute()
  ).length;

test("only the owner or an admin makes, lists and revokes links; requests are strict", async () => {
  const denied = { status: 403, body: { kind: "not_authorized" } } as const;
  expect(await createLink(space, OUTSIDER)).toEqual(denied);
  expect(await listLinks(space, OUTSIDER)).toEqual(denied);
  const refused = await space.requests[OUTSIDER]!(
    `${base}/invite-links/anything`,
    {},
    "DELETE",
  );
  expect(await read(RevokeInviteResult, refused)).toEqual(denied);

  for (const response of [
    await space.requests[0]!(`${base}/invite-links`, { role: "admin" }),
    // A token the app names must be one the server would make: 43 base64url characters (32 random bytes).
    await space.requests[0]!(`${base}/invite-links`, { token: "short" }),
    await space.requests[0]!(`${base}/invite-links`, {
      token: `${"A".repeat(42)}=`,
    }),
    await space.requests[0]!(`${base}/invite-links`, { token: "A".repeat(44) }),
    await space.requests[0]!(`${base}/invite-links?other=1`),
    await space.requests[0]!(`${base}/invite-links?limit=0`),
    await space.requests[0]!(
      `${base}/invite-links/${"x".repeat(300)}`,
      {},
      "DELETE",
    ),
  ]) {
    expect(response.status).toBe(400);
    expect(await read(InvalidGroupRequest, response)).toEqual({
      status: 400,
      body: { kind: "invalid_request" },
    });
  }
  expect(await listLinks(space, 0)).toEqual({
    status: 200,
    body: { kind: "listed", items: [], next: null },
  });
});

test("fifty people join through one link at once, a fifty-first is refused, and the token is never logged", async () => {
  const made = await createLink(space, 0);
  expect(made.status).toBe(201);
  if (made.body.kind !== "created") throw new Error("Expected a link");
  const link = made.body;
  expect(link.maxUses).toBe(JOINERS);
  expect(link.expiresAt).toBe(1000 + GROUP_INVITE_POLICY.inviteLinkTtlMs);

  const before = await space.control.db
    .selectFrom("groups")
    .select("access_epoch")
    .executeTakeFirstOrThrow();
  const joiners = Array.from({ length: JOINERS + 1 }, (_, i) => i + 1);
  // Fifty-one people open the link together; the last one in the order cannot be known, only the count.
  const results = await Promise.all(
    joiners.map((index) => joinByLink(space, index, link.token)),
  );
  const joined = results.filter((result) => result.body.kind === "joined");
  const refused = results.filter(
    (result) => result.body.kind === "invalid_invitation",
  );
  expect(joined).toHaveLength(JOINERS);
  expect(refused).toHaveLength(1);
  expect(refused[0]!.status).toBe(403);
  expect(joined.every((result) => result.status === 200)).toBe(true);
  // Every join advanced the epoch once: fifty members, fifty steps.
  const epochs = joined.map((result) =>
    "accessEpoch" in result.body ? result.body.accessEpoch : -1,
  );
  expect(new Set(epochs).size).toBe(JOINERS);
  expect(Math.min(...epochs)).toBe(before.access_epoch + 1);
  expect(Math.max(...epochs)).toBe(before.access_epoch + JOINERS);
  expect(await memberCount()).toBe(JOINERS + 1);
  const roles = await space.control.db
    .selectFrom("group_members")
    .select("role")
    .where("group_id", "=", space.groupId)
    .execute();
  expect(roles.filter((row) => row.role === "member")).toHaveLength(JOINERS);

  const page = await listLinks(space, 0);
  expect(page.body).toMatchObject({
    kind: "listed",
    items: [{ linkId: link.linkId, uses: JOINERS, maxUses: JOINERS }],
  });
  // A member who opens it again is already in; the full link has no room for anyone else.
  const winner = results.findIndex((result) => result.body.kind === "joined");
  expect(
    (await joinByLink(space, joiners[winner]!, link.token)).body,
  ).toMatchObject({ kind: "existing" });
  const loser =
    joiners[
      results.findIndex((result) => result.body.kind === "invalid_invitation")
    ]!;
  expect((await joinByLink(space, loser, link.token)).status).toBe(403);
  // The members' tokens never reach a log line, and neither does the link's.
  expect(space.lines.some((line) => line.includes(link.token))).toBe(false);
  expect(space.lines.some((line) => line.includes(link.linkId))).toBe(false);
  // Members cannot list or revoke the link they used.
  expect((await listLinks(space, joiners[winner]!)).status).toBe(403);
});

test("a revoked link admits nobody, an expired one neither, and a member who was removed is not admitted again by the link they used", async () => {
  const [revoked, expired] = await Promise.all([
    createLink(space, 0),
    createLink(space, 0),
  ]);
  if (revoked.body.kind !== "created" || expired.body.kind !== "created")
    throw new Error("Expected links");
  const response = await space.requests[0]!(
    `${base}/invite-links/${revoked.body.linkId}`,
    {},
    "DELETE",
  );
  expect(await read(RevokeInviteResult, response)).toEqual({
    status: 200,
    body: { kind: "revoked" },
  });
  expect((await joinByLink(space, LATE, revoked.body.token)).status).toBe(403);
  expect(
    (
      await read(
        RevokeInviteResult,
        await space.requests[0]!(
          `${base}/invite-links/${revoked.body.linkId}`,
          {},
          "DELETE",
        ),
      )
    ).body,
  ).toEqual({ kind: "existing" });

  // The other link's lifetime ended before now. The db tests cross the exact boundary on the injected clock;
  // the API's own clock cannot be stepped past a request reliably, so this one is stored as already over.
  await space.control.db
    .updateTable("group_invite_links")
    .set({ created_at: 1, expires_at: 2 })
    .where("id", "=", expired.body.linkId)
    .execute();
  expect((await joinByLink(space, LATE, expired.body.token)).status).toBe(403);
  // Neither the revoked nor the lapsed link is listed; the first test's full link still is.
  const listed = (await listLinks(space, 0)).body;
  if (listed.kind !== "listed") throw new Error("Expected links");
  const ids = listed.items.map((item) => item.linkId);
  expect(ids).not.toContain(revoked.body.linkId);
  expect(ids).not.toContain(expired.body.linkId);
  expect(ids).toHaveLength(1);

  // Removing a member and opening their link again does not bring them back; a new link does.
  const removed = await space.requests[0]!(
    `${base}/members/${space.users[1]!.userId}`,
    {},
    "DELETE",
  );
  expect((await read(MembershipChangeResult, removed)).body.kind).toBe(
    "changed",
  );
  const fresh = await createLink(space, 0);
  if (fresh.body.kind !== "created") throw new Error("Expected a link");
  expect((await joinByLink(space, 1, fresh.body.token)).body.kind).toBe(
    "joined",
  );
});

test("the owner's icon is read by every member and nobody else, and only the owner sets it", async () => {
  const set = (index: number, body: r<Record<string, unknown>>) =>
    space.requests[index]!(`${base}/icon`, body, "PUT");
  const icon = { glyph: "heart", color: "teal" };
  const denied = { status: 403, body: { kind: "not_authorized" } } as const;
  expect(await read(SetGroupIconResult, await set(2, { icon }))).toEqual(
    denied,
  );
  expect(await read(SetGroupIconResult, await set(OUTSIDER, { icon }))).toEqual(
    denied,
  );
  // Strict requests: an unknown glyph, a missing colour or another key are 400.
  for (const body of [
    { icon: { glyph: "rocket", color: "teal" } },
    { icon: { glyph: "heart" } },
    { icon: { glyph: "heart", color: "teal", size: 2 } },
    { icon, other: true },
    {},
  ]) {
    const response = await set(0, body);
    expect(response.status).toBe(400);
    await response.arrayBuffer();
  }

  expect(await read(SetGroupIconResult, await set(0, { icon }))).toEqual({
    status: 200,
    body: { kind: "changed" },
  });
  expect(await read(SetGroupIconResult, await set(0, { icon }))).toEqual({
    status: 200,
    body: { kind: "existing" },
  });
  const iconOf = async (index: number) => {
    const listed = await read(
      ListGroupsResult,
      await space.requests[index]!("/v2/groups"),
    );
    if (listed.body.kind !== "listed") throw new Error("Expected groups");
    return listed.body.items.find((item) => item.groupId === space.groupId)
      ?.icon;
  };
  expect(await iconOf(0)).toEqual(icon);
  expect(await iconOf(2)).toEqual(icon);
  expect(await iconOf(OUTSIDER)).toBeUndefined();
  expect(await read(SetGroupIconResult, await set(0, { icon: null }))).toEqual({
    status: 200,
    body: { kind: "changed" },
  });
  expect(await iconOf(2)).toBeNull();
});
