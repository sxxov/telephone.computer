import {
  CreateGroupResult,
  InviteMembersResult,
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
  const unfunded = parseResponse(CreateGroupResult, await denied.json());
  expect(denied.status).toBe(403);
  expect(
    !(unfunded instanceof type.errors) &&
      unfunded.kind === "entitlement_required",
  ).toBe(true);
  const replay = await requests[0]!("/v2/groups", {
    operationId: "fifty-member-create",
    name: "Synthetic fifty member group",
  });
  const existing = parseResponse(CreateGroupResult, await replay.json());
  expect(replay.status).toBe(200);
  expect(
    !(existing instanceof type.errors) &&
      existing.kind === "existing" &&
      existing.groupId === groupId,
  ).toBe(true);
  const conflict = await requests[0]!("/v2/groups", {
    operationId: "fifty-member-create",
    name: "Different synthetic group name",
  });
  const conflicting = parseResponse(CreateGroupResult, await conflict.json());
  expect(conflict.status).toBe(409);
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
  await denied.arrayBuffer();
  expect(denied.status).toBe(403);
  const promoted = await requests[0]!(
    `${base}/members/${users[1]!.userId}`,
    { role: "admin" },
    "PATCH",
  );
  const promotion = parseResponse(
    MembershipChangeResult,
    await promoted.json(),
  );
  expect(promoted.status).toBe(200);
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
  await protectedOwner.arrayBuffer();
  expect(protectedOwner.status).toBe(403);
  const ownerLeave = await requests[0]!(`${base}/leave`, {});
  await ownerLeave.arrayBuffer();
  expect(ownerLeave.status).toBe(403);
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
  const removal = parseResponse(MembershipChangeResult, await removed.json());
  expect(removed.status).toBe(200);
  expect(!(removal instanceof type.errors) && removal.kind === "changed").toBe(
    true,
  );
  if (removal instanceof type.errors || removal.kind !== "changed")
    throw new Error("Invalid member removal response");
  expect(removal.accessEpoch).toBe(beforeEpoch + 1);
  const denied = await requests[2]!(`${base}/selection`);
  await denied.arrayBuffer();
  expect(denied.status).toBe(403);
  const left = await requests[3]!(`${base}/leave`, {});
  const leaving = parseResponse(MembershipChangeResult, await left.json());
  expect(left.status).toBe(200);
  expect(!(leaving instanceof type.errors) && leaving.kind === "changed").toBe(
    true,
  );
  if (leaving instanceof type.errors || leaving.kind !== "changed")
    throw new Error("Invalid member leave response");
  expect(leaving.accessEpoch).toBe(beforeEpoch + 2);
  const response = await requests[0]!(`${base}/invitations`, {
    emails: [users[2]!.email],
    role: "member",
  });
  const invited = parseResponse(InviteMembersResult, await response.json());
  expect(response.status).toBe(201);
  if (invited instanceof type.errors || invited.kind !== "invited")
    throw new Error("Invalid membership invitation response");
  const invitation = invited.invitations[0]!;
  const revoked = await requests[0]!(
    `${base}/invitations/${invitation.invitationId}`,
    {},
    "DELETE",
  );
  const revocation = parseResponse(RevokeInviteResult, await revoked.json());
  expect(revoked.status).toBe(200);
  expect(
    !(revocation instanceof type.errors) && revocation.kind === "revoked",
  ).toBe(true);
  const rejected = await requests[2]!(
    `/v2/groups/invitations/${invitation.invitationId}/accept`,
    {},
  );
  const joining = parseResponse(JoinGroupResult, await rejected.json());
  expect(rejected.status).toBe(403);
  expect(
    !(joining instanceof type.errors) && joining.kind === "invalid_invitation",
  ).toBe(true);
}
