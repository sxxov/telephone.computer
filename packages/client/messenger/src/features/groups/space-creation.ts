import type { ApiClient } from "../../api/client";
import type { CreatedProgress } from "./draft";
import {
  createPaidGroup,
  type CreationOutcome,
  type CreationScope,
  type PendingGroupCreation,
} from "./creation";
import {
  changeRegisteredSelection,
  type ChatIdentity,
  type Installation,
} from "./registration";
import { inviteMember, readSelectionPage, type Invitation } from "./requests";

/** How the chosen chats go to the new group: every chat, or the listed ones. */
type SelectionPick = {
  all: boolean;
  /** The chosen chats on this phone; the server learns them before it assigns them. */
  chats: readonly r<ChatIdentity>[];
};

/** Why choosing the chats did not finish: the server's answer, or this phone's refusal. */
type SelectFailure = Exclude<
  Awaited<ReturnType<typeof changeRegisteredSelection>>,
  "changed" | "existing"
>;

type SelectOutcome = Awaited<ReturnType<typeof changeRegisteredSelection>>;

/** The three calls creating a Space makes; the app passes the real ones, tests fakes. */
export type CreationSteps = {
  create: (name: string) => Promise<CreationOutcome>;
  select: (groupId: string, pick: r<SelectionPick>) => Promise<SelectOutcome>;
  invite: (
    groupId: string,
    email: string,
  ) => Promise<Invitation | { kind: "not_authorized" }>;
};

/** What the app must have to create a Space. */
export type LiveDeps = {
  readonly client: ApiClient;
  readonly store: PendingGroupCreation;
  readonly scope: r<CreationScope>;
  readonly installation: r<Installation>;
  /** Tells the sync services a selection change settled. */
  readonly settled: () => void;
};

async function selectChats(
  deps: LiveDeps,
  groupId: string,
  pick: r<SelectionPick>,
): Promise<SelectOutcome> {
  const { client, installation, settled } = deps;
  if (pick.all) {
    // Select All needs the epoch the group is at now.
    const page = await readSelectionPage(client, groupId, null);
    if (page.kind !== "selection") return page.kind;
    return changeRegisteredSelection(
      client,
      groupId,
      { kind: "mode", mode: "all", expectedAccessEpoch: page.accessEpoch },
      pick.chats,
      installation,
      settled,
    );
  }
  // Each change names its chat; the chats are registered with the first one.
  let register: readonly r<ChatIdentity>[] = pick.chats;
  let outcome: SelectOutcome = "existing";
  for (const chat of pick.chats) {
    outcome = await changeRegisteredSelection(
      client,
      groupId,
      { kind: "assign", chatKey: chat.chatKey },
      register,
      installation,
      settled,
    );
    register = [];
    if (outcome !== "changed" && outcome !== "existing") return outcome;
  }
  return outcome;
}

/** The real calls: the pilot-grant creation, the selection routes and email invitations. */
export function liveCreationSteps(deps: LiveDeps): CreationSteps {
  return {
    create: (name: string) =>
      createPaidGroup(deps.store, deps.client, deps.scope, name),
    select: (groupId: string, pick: r<SelectionPick>) =>
      selectChats(deps, groupId, pick),
    invite: (groupId: string, email: string) =>
      inviteMember(deps.client, groupId, { email, role: "member" }),
  };
}

/** What the person typed and chose in the steps. */
export type SpaceRequest = {
  name: string;
  all: boolean;
  chats: readonly r<ChatIdentity>[];
  emails: readonly string[];
  /** Where an earlier try got to: a retry carries on from there. */
  created: r<CreatedProgress> | null;
};

/** An invitation the server issued, for the owner to pass on. */
export type IssuedInvitation = { email: string; token: string };

export type CreateSpaceResult =
  | {
      kind: "created";
      groupId: string;
      invitations: readonly IssuedInvitation[];
    }
  | {
      kind: "create_failed";
      outcome: Exclude<CreationOutcome["kind"], "created">;
    }
  | { kind: "select_failed"; outcome: SelectFailure }
  | { kind: "invite_failed"; email: string };

/**
 * Creates the Space, shares the chosen chats with it, and invites the people
 * named by email, in that order (C46: always a new group). Each stage reports
 * its progress when it is done, and a retry with that progress carries on from
 * it, so a failure after the Space exists never makes a second Space or
 * repeats an invitation. Calls that fail outright throw: the caller reports
 * them and retries the same request.
 */
export async function createSpace(
  steps: r<CreationSteps>,
  request: r<SpaceRequest>,
  onProgress: (progress: r<CreatedProgress>) => void,
): Promise<CreateSpaceResult> {
  let progress: CreatedProgress | null =
    request.created === null
      ? null
      : { ...request.created, invited: [...request.created.invited] };
  if (progress === null) {
    const outcome = await steps.create(request.name);
    if (outcome.kind !== "created")
      return { kind: "create_failed", outcome: outcome.kind };
    progress = { groupId: outcome.groupId, selected: false, invited: [] };
    onProgress(progress);
  }
  const { groupId } = progress;
  if (!progress.selected) {
    const outcome = await steps.select(groupId, {
      all: request.all,
      chats: request.chats,
    });
    if (outcome !== "changed" && outcome !== "existing")
      return { kind: "select_failed", outcome };
    progress = { ...progress, selected: true };
    onProgress(progress);
  }
  const invitations: IssuedInvitation[] = [];
  for (const email of request.emails) {
    if (progress.invited.includes(email)) continue;
    const invited = await steps.invite(groupId, email);
    if (invited.kind !== "invited") return { kind: "invite_failed", email };
    invitations.push({ email, token: invited.token });
    progress = { ...progress, invited: [...progress.invited, email] };
    onProgress(progress);
  }
  return { kind: "created", groupId, invitations };
}
