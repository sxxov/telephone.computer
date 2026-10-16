import type { GroupIcon } from "@common/contracts/http/group-icons";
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
import {
  createInviteLink,
  inviteMember,
  readSelectionPage,
  setGroupIcon,
  type Invitation,
  type InviteLink,
} from "./requests";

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

/** The calls creating a Space makes; the app passes the real ones, tests fakes. */
export type CreationSteps = {
  create: (name: string) => Promise<CreationOutcome>;
  select: (groupId: string, pick: r<SelectionPick>) => Promise<SelectOutcome>;
  /** Stores the chosen preset icon on the Space. */
  setIcon: (
    groupId: string,
    icon: r<GroupIcon>,
  ) => Promise<"changed" | "existing" | "not_authorized">;
  invite: (
    groupId: string,
    email: string,
  ) => Promise<Invitation | { kind: "not_authorized" }>;
  /** Makes the Space's invite link. */
  link: (groupId: string) => Promise<InviteLink | { kind: "not_authorized" }>;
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

/** The real calls: the pilot-grant creation, the selection routes, the icon, email invitations and the invite link. */
export function liveCreationSteps(deps: LiveDeps): CreationSteps {
  return {
    create: (name: string) =>
      createPaidGroup(deps.store, deps.client, deps.scope, name),
    select: (groupId: string, pick: r<SelectionPick>) =>
      selectChats(deps, groupId, pick),
    setIcon: (groupId: string, icon: r<GroupIcon>) =>
      setGroupIcon(deps.client, groupId, icon),
    invite: (groupId: string, email: string) =>
      inviteMember(deps.client, groupId, { email, role: "member" }),
    link: (groupId: string) => createInviteLink(deps.client, groupId),
  };
}

/** What the person typed and chose in the steps. */
export type SpaceRequest = {
  name: string;
  all: boolean;
  chats: readonly r<ChatIdentity>[];
  /** The preset icon to store on the Space, or null for none. */
  icon: r<GroupIcon> | null;
  emails: readonly string[];
  /** Whether to make the Space's invite link: the owner chose it, or marked someone to invite by it. */
  link: boolean;
  /** Where an earlier try got to: a retry carries on from there. */
  created: r<CreatedProgress> | null;
};

/** An invitation the server issued, for the owner to pass on. */
export type IssuedInvitation = { email: string; token: string };

/** The invite link made with the Space: its token is shown once, so it is kept in memory for the owner to share. */
export type IssuedLink = {
  groupId: string;
  linkId: string;
  token: string;
  expiresAt: number;
  maxUses: number;
};

export type CreateSpaceResult =
  | {
      kind: "created";
      groupId: string;
      invitations: readonly IssuedInvitation[];
      link: IssuedLink | null;
    }
  | {
      kind: "create_failed";
      outcome: Exclude<CreationOutcome["kind"], "created">;
    }
  | { kind: "select_failed"; outcome: SelectFailure }
  | { kind: "icon_failed" }
  | { kind: "invite_failed"; email: string }
  | { kind: "link_failed" };

type Progress = (progress: r<CreatedProgress>) => void;

/** The Space, made now or by an earlier try; or why it could not be made. */
async function begin(
  steps: r<CreationSteps>,
  request: r<SpaceRequest>,
  onProgress: Progress,
): Promise<CreatedProgress | CreateSpaceResult> {
  if (request.created !== null)
    return { ...request.created, invited: [...request.created.invited] };
  const outcome = await steps.create(request.name);
  if (outcome.kind !== "created")
    return { kind: "create_failed", outcome: outcome.kind };
  const progress = {
    groupId: outcome.groupId,
    selected: false,
    icon: false,
    invited: [],
  };
  onProgress(progress);
  return progress;
}

/** Shares the chosen chats and stores the chosen icon, each once. */
async function configure(
  steps: r<CreationSteps>,
  request: r<SpaceRequest>,
  start: r<CreatedProgress>,
  onProgress: Progress,
): Promise<CreatedProgress | CreateSpaceResult> {
  let progress: CreatedProgress = { ...start, invited: [...start.invited] };
  if (!progress.selected) {
    const outcome = await steps.select(progress.groupId, {
      all: request.all,
      chats: request.chats,
    });
    if (outcome !== "changed" && outcome !== "existing")
      return { kind: "select_failed", outcome };
    progress = { ...progress, selected: true };
    onProgress(progress);
  }
  if (request.icon !== null && !progress.icon) {
    const outcome = await steps.setIcon(progress.groupId, request.icon);
    if (outcome === "not_authorized") return { kind: "icon_failed" };
    progress = { ...progress, icon: true };
    onProgress(progress);
  }
  return progress;
}

/** Invites the people named by email, skipping those an earlier try invited. */
async function inviteAll(
  steps: r<CreationSteps>,
  request: r<SpaceRequest>,
  start: r<CreatedProgress>,
  onProgress: Progress,
): Promise<{ invitations: readonly IssuedInvitation[] } | CreateSpaceResult> {
  let progress: CreatedProgress = { ...start, invited: [...start.invited] };
  const invitations: IssuedInvitation[] = [];
  for (const email of request.emails) {
    if (progress.invited.includes(email)) continue;
    const invited = await steps.invite(progress.groupId, email);
    if (invited.kind !== "invited") return { kind: "invite_failed", email };
    invitations.push({ email, token: invited.token });
    progress = { ...progress, invited: [...progress.invited, email] };
    onProgress(progress);
  }
  return { invitations };
}

/**
 * Creates the Space, shares the chosen chats with it, stores its icon, invites
 * the people named by email and makes its invite link, in that order (C46:
 * always a new group). Each stage but the last reports its progress when it
 * is done, and a retry with that progress carries on from it, so a failure
 * after the Space exists never makes a second Space or repeats an invitation.
 * The link comes last, so a try that made it has nothing left to repeat.
 * Calls that fail outright throw: the caller reports them and retries the
 * same request.
 */
export async function createSpace(
  steps: r<CreationSteps>,
  request: r<SpaceRequest>,
  onProgress: Progress,
): Promise<CreateSpaceResult> {
  const begun = await begin(steps, request, onProgress);
  if ("kind" in begun) return begun;
  const configured = await configure(steps, request, begun, onProgress);
  if ("kind" in configured) return configured;
  const invited = await inviteAll(steps, request, configured, onProgress);
  if ("kind" in invited) return invited;
  const { groupId } = configured;
  if (!request.link)
    return {
      kind: "created",
      groupId,
      invitations: invited.invitations,
      link: null,
    };
  const link = await steps.link(groupId);
  if (link.kind !== "created") return { kind: "link_failed" };
  return {
    kind: "created",
    groupId,
    invitations: invited.invitations,
    link: {
      groupId,
      linkId: link.linkId,
      token: link.token,
      expiresAt: link.expiresAt,
      maxUses: link.maxUses,
    },
  };
}
