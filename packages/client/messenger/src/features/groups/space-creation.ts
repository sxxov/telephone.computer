import type { GroupIcon } from "@common/contracts/http/group-icons";
import { CHAT_REGISTRATION_MAX } from "@common/contracts/limits";
import type { ApiClient } from "../../api/client";
import type { CreatedProgress, SpaceChoices } from "./draft";
import {
  CreationTimeout,
  createPaidGroup,
  restChats,
  type CreationOutcome,
  type CreationScope,
  type PendingGroupCreation,
  type SavedCreation,
} from "./creation";
import {
  changeRegisteredSelection,
  registerChats,
  type ChatIdentity,
  type DeviceRefusal,
} from "./registration";
import { inviteEmails, type InviteOutcome } from "./invitations";
import { createInviteLink, setGroupIcon, type InviteLink } from "./requests";

/** Why choosing the chats did not finish: the server's answer, or this phone's refusal. */
type SelectFailure = Exclude<
  Awaited<ReturnType<typeof changeRegisteredSelection>>,
  "changed" | "existing"
>;

type SelectOutcome = Awaited<ReturnType<typeof changeRegisteredSelection>>;

/** The calls creating a Space makes; the app passes the real ones, tests fakes. */
export type CreationSteps = {
  /** Registers the chats, then makes the Space with its first chats in one request. */
  create: (
    saved: r<SavedCreation>,
    register: readonly r<ChatIdentity>[],
    signal: AbortSignal,
  ) => Promise<CreationOutcome>;
  /** Shares the picked chats the creation request could not carry. */
  select: (
    groupId: string,
    chats: readonly r<ChatIdentity>[],
    signal: AbortSignal,
  ) => Promise<SelectOutcome>;
  /** Stores the chosen preset icon on the Space. */
  setIcon: (
    groupId: string,
    icon: r<GroupIcon>,
    signal: AbortSignal,
  ) => Promise<"changed" | "existing" | "not_authorized">;
  /** Invites the addresses (C137): each invite shows in the app of whoever signs in with it. */
  invite: (
    groupId: string,
    emails: readonly string[],
    signal: AbortSignal,
  ) => Promise<InviteOutcome>;
  /** Makes the Space's invite link with the token the owner already shared. */
  link: (
    groupId: string,
    token: string,
    signal: AbortSignal,
  ) => Promise<InviteLink | { kind: "not_authorized" | "seat_limit" }>;
};

/** What the app must have to create a Space. */
export type LiveDeps = {
  readonly client: ApiClient;
  /** Tells the sync services a selection change settled. */
  readonly settled: () => void;
};

/** Gives up between calls once the budget is spent, so a long run of calls stops at it too. */
function checkBudget(signal: AbortSignal): void {
  if (signal.aborted) throw new CreationTimeout();
}

/** Registers the chats a page at a time, so the budget is checked between pages. */
async function registerAhead(
  deps: LiveDeps,
  chats: readonly r<ChatIdentity>[],
  signal: AbortSignal,
): Promise<DeviceRefusal | null> {
  for (let start = 0; start < chats.length; start += CHAT_REGISTRATION_MAX) {
    checkBudget(signal);
    const outcome = await registerChats(
      deps.client,
      chats.slice(start, start + CHAT_REGISTRATION_MAX),
    );
    if (outcome !== "registered") return outcome;
  }
  return null;
}

async function createWithChats(
  deps: LiveDeps,
  saved: r<SavedCreation>,
  register: readonly r<ChatIdentity>[],
  signal: AbortSignal,
): Promise<CreationOutcome> {
  const refused = await registerAhead(deps, register, signal);
  if (refused !== null) return { kind: refused };
  checkBudget(signal);
  const outcome = await createPaidGroup(deps.client, saved, signal);
  // The Space and its chats are settled: the sync services ask about the chats it may have funded.
  if (outcome.kind === "created") deps.settled();
  return outcome;
}

async function assignRest(
  deps: LiveDeps,
  groupId: string,
  chats: readonly r<ChatIdentity>[],
  signal: AbortSignal,
): Promise<SelectOutcome> {
  let outcome: SelectOutcome = "existing";
  for (const chat of chats) {
    checkBudget(signal);
    // The chats were registered before the Space was made.
    outcome = await changeRegisteredSelection(
      deps.client,
      groupId,
      { kind: "assign", chatKey: chat.chatKey },
      [],
      deps.settled,
    );
    if (outcome !== "changed" && outcome !== "existing") return outcome;
  }
  return outcome;
}

/** The real calls: the registration and creation request, the assignment route, the icon, the invites and the invite link. */
export function liveCreationSteps(deps: LiveDeps): CreationSteps {
  return {
    create: (saved, register, signal) =>
      createWithChats(deps, saved, register, signal),
    select: (groupId, chats, signal) =>
      assignRest(deps, groupId, chats, signal),
    setIcon: (groupId, icon, signal) =>
      setGroupIcon(deps.client, groupId, icon, signal),
    invite: (groupId, emails, signal) =>
      inviteEmails(deps.client, groupId, emails, signal),
    link: (groupId, token, signal) =>
      createInviteLink(deps.client, groupId, signal, token),
  };
}

/** What the person typed and chose in the steps. */
export type SpaceRequest = SpaceChoices & {
  /** The Space an earlier try of this flow made: a retry carries on with it. */
  created: r<CreatedProgress> | null;
};

/** The invite link made on the Space's invite page: its token is shown once, so it is kept in memory to share again. */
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
      /**
       * The Space's plan had no seat for the people invited or the shared link (C134): the Space is made, and
       * its owner upgrades it to let them in. Pending invites hold no seat, so only a one-seat plan refuses.
       */
      seatsRefused: boolean;
    }
  | {
      kind: "create_failed";
      outcome: Exclude<CreationOutcome["kind"], "created">;
    }
  | { kind: "select_failed"; outcome: SelectFailure }
  | { kind: "icon_failed" }
  | { kind: "invite_failed" }
  | { kind: "link_failed" };

type Progress = (progress: r<CreatedProgress>) => Promise<void>;

function copy(progress: r<CreatedProgress>): CreatedProgress {
  return { ...progress, invited: [...progress.invited] };
}

/** The Space, made now or by an earlier try; or why it could not be made. */
async function begin(
  steps: r<CreationSteps>,
  saved: r<SavedCreation>,
  register: readonly r<ChatIdentity>[],
  onProgress: Progress,
  signal: AbortSignal,
): Promise<CreatedProgress | CreateSpaceResult> {
  if (saved.progress !== null) return copy(saved.progress);
  const outcome = await steps.create(saved, register, signal);
  if (outcome.kind !== "created")
    return { kind: "create_failed", outcome: outcome.kind };
  // The request carried the chats it could; a longer pick is shared next.
  const progress = {
    groupId: outcome.groupId,
    selected: restChats(saved.choices).length === 0,
    icon: false,
    invited: [],
    link: false,
  };
  await onProgress(progress);
  return progress;
}

/** Shares the picked chats the creation could not carry and stores the chosen icon, each once. */
async function configure(
  steps: r<CreationSteps>,
  choices: r<SpaceChoices>,
  start: r<CreatedProgress>,
  onProgress: Progress,
  signal: AbortSignal,
): Promise<CreatedProgress | CreateSpaceResult> {
  let progress = copy(start);
  if (!progress.selected) {
    const outcome = await steps.select(
      progress.groupId,
      restChats(choices),
      signal,
    );
    if (outcome !== "changed" && outcome !== "existing")
      return { kind: "select_failed", outcome };
    progress = { ...progress, selected: true };
    await onProgress(progress);
  }
  if (choices.icon !== null && !progress.icon) {
    checkBudget(signal);
    const outcome = await steps.setIcon(progress.groupId, choices.icon, signal);
    if (outcome === "not_authorized") return { kind: "icon_failed" };
    progress = { ...progress, icon: true };
    await onProgress(progress);
  }
  return progress;
}

type Shared = { progress: CreatedProgress; seatsRefused: boolean };

/**
 * Sends the invites the owner added, in one request, then makes the invite link with the token they shared, each
 * once (C137: everyone invited receives the invite when the Space is made). A plan with no seat for them refuses
 * (`seat_limit`, C134): that is told on the result, and not tried again.
 */
async function share(
  steps: r<CreationSteps>,
  choices: r<SpaceChoices>,
  start: r<CreatedProgress>,
  onProgress: Progress,
  signal: AbortSignal,
): Promise<Shared | CreateSpaceResult> {
  let progress = copy(start);
  let seatsRefused = false;
  const remaining = choices.emails.filter(
    (email: string) => !progress.invited.includes(email),
  );
  if (remaining.length > 0) {
    checkBudget(signal);
    const outcome = await steps.invite(progress.groupId, remaining, signal);
    if (outcome.kind === "not_authorized") return { kind: "invite_failed" };
    seatsRefused = outcome.kind === "seat_limit";
    progress = { ...progress, invited: [...choices.emails] };
    await onProgress(progress);
  }
  if (choices.linkToken !== null && !progress.link) {
    checkBudget(signal);
    const link = await steps.link(progress.groupId, choices.linkToken, signal);
    if (link.kind === "not_authorized") return { kind: "link_failed" };
    seatsRefused ||= link.kind === "seat_limit";
    progress = { ...progress, link: true };
    await onProgress(progress);
  }
  return { progress, seatsRefused };
}

/**
 * Makes the Space with its chats in one request, then stores its icon, sends its invites and makes the invite link
 * the owner shared, in that order (C46: always a new group). Each stage reports its progress once it is confirmed,
 * and a retry with that progress (the saved creation) carries on from it, so a failure or a kill after the Space
 * exists never makes a second Space or repeats a stage. Calls that fail outright throw: the caller reports them and
 * retries the same creation. `register` lists the chats to register ahead of the request, which with Select All
 * need not be kept.
 */
async function createSpace(
  steps: r<CreationSteps>,
  saved: r<SavedCreation>,
  register: readonly r<ChatIdentity>[],
  onProgress: Progress,
  signal: AbortSignal,
): Promise<CreateSpaceResult> {
  const { choices } = saved;
  const begun = await begin(steps, saved, register, onProgress, signal);
  if ("kind" in begun) return begun;
  const configured = await configure(steps, choices, begun, onProgress, signal);
  if ("kind" in configured) return configured;
  const shared = await share(steps, choices, configured, onProgress, signal);
  if ("kind" in shared) return shared;
  return {
    kind: "created",
    groupId: configured.groupId,
    seatsRefused: shared.seatsRefused,
  };
}

/** A creation whose refusal means nothing exists under its operation id, so it is forgotten. */
function refusedWithNothingMade(result: r<CreateSpaceResult>): boolean {
  if (result.kind !== "create_failed") return false;
  // `capacity_exhausted` is the one refusal the same operation may succeed after.
  return result.outcome !== "capacity_exhausted";
}

/** What runs a creation: the saved record, who it belongs to and the calls. */
export type CreationRun = {
  readonly store: PendingGroupCreation;
  readonly scope: r<CreationScope>;
  readonly steps: r<CreationSteps>;
};

/**
 * Runs a saved creation from where it stopped. The record is cleared once the Space and every follow-up are
 * confirmed, or the server refused the creation with nothing made; any other stop keeps it for the next try.
 * Past `signal`'s budget the run stops between calls with a `CreationTimeout`.
 */
async function runSaved(
  run: r<CreationRun>,
  saved: r<SavedCreation>,
  register: readonly r<ChatIdentity>[],
  onProgress: (progress: r<CreatedProgress>) => void,
  signal: AbortSignal,
): Promise<CreateSpaceResult> {
  const { store, scope } = run;
  try {
    const result = await createSpace(
      run.steps,
      saved,
      register,
      async (progress) => {
        await store.saveProgress(scope, saved.operationId, progress);
        onProgress(progress);
      },
      signal,
    );
    if (result.kind === "created" || refusedWithNothingMade(result))
      await store.clear(scope, saved.operationId);
    return result;
  } catch (error) {
    if (signal.aborted && !(error instanceof CreationTimeout))
      throw new CreationTimeout({ cause: error });
    throw error;
  }
}

/**
 * Creates the Space this request asks for: the request is saved with its operation id before the first call,
 * so a retry or a restart sends the same operation (C131). An earlier creation the server has not confirmed
 * is sent again as it was, whatever this request chose.
 */
export async function startSpaceCreation(
  run: r<CreationRun>,
  request: r<SpaceRequest>,
  onProgress: (progress: r<CreatedProgress>) => void,
  signal: AbortSignal,
): Promise<CreateSpaceResult> {
  const saved = await run.store.begin(
    run.scope,
    request,
    request.created?.groupId ?? null,
  );
  // With Select All the loaded chats are registered ahead of the request but not saved.
  const register = saved.choices.all ? request.chats : saved.choices.chats;
  return runSaved(run, saved, register, onProgress, signal);
}

/** Carries on with the creation a killed or failed run left in the local database; null when there is none. */
export async function resumeSpaceCreation(
  run: r<CreationRun>,
  onProgress: (progress: r<CreatedProgress>) => void,
  signal: AbortSignal,
): Promise<CreateSpaceResult | null> {
  const saved = await run.store.read(run.scope);
  return saved === null
    ? null
    : runSaved(run, saved, saved.choices.chats, onProgress, signal);
}
