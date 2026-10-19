import type {
  DeclineInvitationResult,
  JoinGroupResult,
  ListGroupInvitationsResult,
  ReceivedInvitationsResult,
} from "@common/contracts/http/groups";
import { GROUP_INVITE_BATCH_MAX } from "@common/contracts/limits";
import type { ApiClient } from "../../api/client";
import { call } from "./requests";
import { groupRoutes } from "./routes";

// Invites matched to the invitee's sign-in email (C137): the owner invites addresses, and whoever signs in with one
// sees the invite in their app and accepts or declines it. No email is sent.

/** What inviting a list of addresses came to: all invited, or why none of the rest were. */
export type InviteOutcome =
  | { kind: "invited"; emails: readonly string[] }
  | { kind: "not_authorized" | "seat_limit"; emails: readonly string[] };

/**
 * Invites the addresses as members, a request per `GROUP_INVITE_BATCH_MAX` (one request for any plan's seats). A
 * refusal stops the rest; `emails` are the addresses invited before it.
 */
export async function inviteEmails(
  client: ApiClient,
  groupId: string,
  emails: readonly string[],
  signal?: AbortSignal,
): Promise<InviteOutcome> {
  const invited: string[] = [];
  for (let start = 0; start < emails.length; start += GROUP_INVITE_BATCH_MAX) {
    const batch = emails.slice(start, start + GROUP_INVITE_BATCH_MAX);
    const body = await call(
      client,
      groupRoutes.invite(groupId),
      { emails: batch, role: "member" },
      signal,
    );
    if (body.kind !== "invited") return { kind: body.kind, emails: invited };
    invited.push(...batch);
  }
  return { kind: "invited", emails: invited };
}

export type SpaceInvitation = Extract<
  ListGroupInvitationsResult,
  { kind: "listed" }
>["items"][number];
export type SpaceInvitationsPage =
  | { kind: "listed"; items: readonly SpaceInvitation[]; next: string | null }
  | { kind: "not_authorized" };

/** One page of a Space's unanswered invites, for its owner or an admin. */
export async function readSpaceInvitationsPage(
  client: ApiClient,
  groupId: string,
  after: string | null,
  signal?: AbortSignal,
): Promise<SpaceInvitationsPage> {
  const body = await call(
    client,
    groupRoutes.invitations(groupId, after),
    undefined,
    signal,
  );
  return body.kind === "listed"
    ? { kind: "listed", items: body.items, next: body.next }
    : { kind: body.kind };
}

export type ReceivedInvitation = ReceivedInvitationsResult["items"][number];

/** The invites waiting for the signed-in person's address, newest first: the first page, which the app asks about. */
export async function readReceivedInvitations(
  client: ApiClient,
  signal?: AbortSignal,
): Promise<readonly ReceivedInvitation[]> {
  return (await call(client, groupRoutes.received(null), undefined, signal))
    .items;
}

/** Accepts an invite: the Space it joined, or why not (a full Space answers `seat_limit`). */
export async function acceptInvitation(
  client: ApiClient,
  invitationId: string,
): Promise<JoinGroupResult> {
  const body = await call(client, groupRoutes.accept(invitationId), undefined);
  return body.kind === "joined" || body.kind === "existing"
    ? { kind: body.kind, groupId: body.groupId, accessEpoch: body.accessEpoch }
    : { kind: body.kind };
}

export async function declineInvitation(
  client: ApiClient,
  invitationId: string,
): Promise<DeclineInvitationResult["kind"]> {
  return (await call(client, groupRoutes.decline(invitationId), undefined))
    .kind;
}
