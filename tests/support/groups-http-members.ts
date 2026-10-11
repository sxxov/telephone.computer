import {
  CreateGroupResult,
  InviteMemberResult,
  JoinGroupResult,
  MembershipChangeResult,
  RevokeInviteResult,
} from "@common/contracts/http/groups";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import { expect } from "bun:test";
import type { createAuthRequest } from "./auth-harness-process";

export async function exercisePaidGroupCreation(
  requests: readonly ReturnType<typeof createAuthRequest>[],
  groupId: string,
) {
  const denied = await requests[1]!("/v2/groups", {
    operationId: "unfunded-group",
    name: "Synthetic unpaid attempt",
  });
  expect(denied.status).toBe(403);
  const unfunded = parseResponse(CreateGroupResult, await denied.json());
  expect(
    !(unfunded instanceof type.errors) &&
      unfunded.kind === "entitlement_required",
  ).toBe(true);
  const replay = await requests[0]!("/v2/groups", {
    operationId: "fifty-member-create",
    name: "Synthetic fifty member group",
  });
  expect(replay.status).toBe(200);
  const existing = parseResponse(CreateGroupResult, await replay.json());
  expect(
    !(existing instanceof type.errors) &&
      existing.kind === "existing" &&
      existing.groupId === groupId,
  ).toBe(true);
  const conflict = await requests[0]!("/v2/groups", {
    operationId: "fifty-member-create",
    name: "Different synthetic group name",
  });
  expect(conflict.status).toBe(409);
  const conflicting = parseResponse(CreateGroupResult, await conflict.json());
  expect(
    !(conflicting instanceof type.errors) &&
      conflicting.kind === "operation_conflict",
  ).toBe(true);
}

export async function exerciseGroupRoles(
  requests: readonly ReturnType<typeof createAuthRequest>[],
  users: r<readonly { userId: string; email: string }[]>,
  groupId: string,
  beforeEpoch: number,
) {
  const base = `/v2/groups/${groupId}`;
  const denied = await requests[1]!(
    `${base}/members/${users[2]!.userId}`,
    { role: "admin" },
    "PATCH",
  );
  expect(denied.status).toBe(403);
  const promoted = await requests[0]!(
    `${base}/members/${users[1]!.userId}`,
    { role: "admin" },
    "PATCH",
  );
  expect(promoted.status).toBe(200);
  const promotion = parseResponse(
    MembershipChangeResult,
    await promoted.json(),
  );
  expect(
    !(promotion instanceof type.errors) && promotion.kind === "changed",
  ).toBe(true);
  if (promotion instanceof type.errors || promotion.kind !== "changed")
    throw new Error("Invalid role mutation response");
  expect(promotion.accessEpoch).toBe(beforeEpoch + 1);
  const protectedOwner = await requests[1]!(
    `${base}/members/${users[0]!.userId}`,
    {},
    "DELETE",
  );
  expect(protectedOwner.status).toBe(403);
  expect((await requests[0]!(`${base}/leave`, {})).status).toBe(403);
}

export async function exerciseGroupMembership(
  requests: readonly ReturnType<typeof createAuthRequest>[],
  users: r<readonly { userId: string; email: string }[]>,
  groupId: string,
  beforeEpoch: number,
) {
  const base = `/v2/groups/${groupId}`;
  const removed = await requests[1]!(
    `${base}/members/${users[2]!.userId}`,
    {},
    "DELETE",
  );
  expect(removed.status).toBe(200);
  const removal = parseResponse(MembershipChangeResult, await removed.json());
  expect(!(removal instanceof type.errors) && removal.kind === "changed").toBe(
    true,
  );
  if (removal instanceof type.errors || removal.kind !== "changed")
    throw new Error("Invalid member removal response");
  expect(removal.accessEpoch).toBe(beforeEpoch + 1);
  expect((await requests[2]!(`${base}/selection`)).status).toBe(403);
  const left = await requests[3]!(`${base}/leave`, {});
  expect(left.status).toBe(200);
  const leaving = parseResponse(MembershipChangeResult, await left.json());
  expect(!(leaving instanceof type.errors) && leaving.kind === "changed").toBe(
    true,
  );
  if (leaving instanceof type.errors || leaving.kind !== "changed")
    throw new Error("Invalid member leave response");
  expect(leaving.accessEpoch).toBe(beforeEpoch + 2);
  const response = await requests[0]!(`${base}/invitations`, {
    email: users[2]!.email,
    role: "member",
  });
  expect(response.status).toBe(201);
  const invitation = parseResponse(InviteMemberResult, await response.json());
  if (invitation instanceof type.errors || invitation.kind !== "invited")
    throw new Error("Invalid membership invitation response");
  const revoked = await requests[0]!(
    `${base}/invitations/${invitation.invitationId}`,
    {},
    "DELETE",
  );
  expect(revoked.status).toBe(200);
  const revocation = parseResponse(RevokeInviteResult, await revoked.json());
  expect(
    !(revocation instanceof type.errors) && revocation.kind === "revoked",
  ).toBe(true);
  const rejected = await requests[2]!("/v2/groups/join", {
    token: invitation.token,
  });
  expect(rejected.status).toBe(403);
  const joining = parseResponse(JoinGroupResult, await rejected.json());
  expect(
    !(joining instanceof type.errors) && joining.kind === "invalid_invitation",
  ).toBe(true);
}
