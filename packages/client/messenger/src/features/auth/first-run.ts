import { countText } from "../../lib/format";
import type { InventoryState } from "../connections/api";
import type { RecordedStep } from "./first-run-record";
import type { FirstRunSnapshot } from "./first-run-store";

// The first run (FTUE01 to FTUE11): which screen follows which, when the app
// opens it, and the little state the screens share. The screens only draw and
// dispatch; the order and the entry rules are here, where they are tested.

export type FirstRunStep =
  | "welcome"
  | "how-it-works"
  | "about-you"
  | "link-apps"
  | "importing"
  | "notifications"
  | "first-space"
  | "done";

/** The route of each step. Linking an app is a branch off link-apps, not a step. */
const FIRST_RUN_PATH: Record<FirstRunStep, string> = {
  welcome: "/onboarding",
  "how-it-works": "/onboarding/how-it-works",
  "about-you": "/onboarding/about-you",
  "link-apps": "/onboarding/link-apps",
  importing: "/onboarding/importing",
  notifications: "/onboarding/notifications",
  "first-space": "/onboarding/first-space",
  done: "/onboarding/done",
};

const ORDER: readonly FirstRunStep[] = [
  "welcome",
  "how-it-works",
  "about-you",
  "link-apps",
  "importing",
  "notifications",
  "first-space",
  "done",
];

/** The route Chats opens at. */
const CHATS_PATH = "/chats";

/** The route of the screen after a step; after the last one the app opens. */
export function pathAfter(step: FirstRunStep): string {
  const next = ORDER[ORDER.indexOf(step) + 1];
  return next === undefined ? CHATS_PATH : FIRST_RUN_PATH[next];
}

/** The route of a step, where a killed app resumes the first run. */
function pathOfStep(step: FirstRunStep): string {
  return FIRST_RUN_PATH[step];
}

/** Where the app opens the first run: the welcome when signed out, "How It Works" when signed in with no record of it. */
const FIRST_RUN_ENTRY = FIRST_RUN_PATH.welcome;
const HOW_IT_WORKS_ENTRY = FIRST_RUN_PATH["how-it-works"];

/** The three feature pages of "How It Works", with their pager. */
export const HOW_IT_WORKS = [
  {
    title: "One Inbox",
    subtitle:
      "WhatsApp, Instagram and Messenger in one calm list. Reply from one place.",
  },
  {
    title: "Memories That Help",
    subtitle:
      "Facts from your chats become memories, with sources, that help you reply.",
  },
  {
    title: "Private by Design",
    subtitle:
      "Your chat history stays on your phone. Chats you memorise are processed, then discarded.",
  },
] as const;

export type PagerAction = { type: "next" } | { type: "goto"; page: number };

/** The pager's page after an action; it stays between the first page and the last. */
export function reducePage(page: number, action: r<PagerAction>): number {
  const last = HOW_IT_WORKS.length - 1;
  const wanted = action.type === "next" ? page + 1 : action.page;
  return Math.min(last, Math.max(0, wanted));
}

/** The pager's button, and whether Skip is offered: not on the last page. */
export function pagerButton(page: number): {
  label: string;
  last: boolean;
} {
  const last = page >= HOW_IT_WORKS.length - 1;
  return { label: last ? "Continue" : "Next", last };
}

/**
 * Where a sign-in goes next. A phone that already has a chat app linked (the
 * person signed out and in again, or reinstalled over the same data) needs no
 * first run: it opens Chats. Every other phone starts at "How It Works".
 */
export function pathAfterSignIn(linkedCount: number): {
  path: string;
  finish: boolean;
} {
  return linkedCount > 0
    ? { path: CHATS_PATH, finish: true }
    : { path: FIRST_RUN_PATH["how-it-works"], finish: false };
}

/**
 * Whether the person has an API session on this phone, as far as it is known:
 * `unconfigured` for a build with no API and `unreadable` when the keychain
 * would not answer: neither can tell a new phone from a returning one, so the
 * app opens Chats as it always did.
 */
type SessionState =
  "unknown" | "none" | "present" | "unconfigured" | "unreadable";

export type EntryInput = {
  /** The screen on show is already in the first run. */
  inFirstRun: boolean;
  /** The session cookie in the keychain: a local read, no network. */
  session: SessionState;
  /** What the API said about the account, once it has. */
  account: "unknown" | "signed_in" | "signed_out" | "other";
  /** Whether a chat app is linked on this phone: still being read, unreadable, or read. */
  linked: "loading" | "failed" | "none" | "some";
  /**
   * What this phone kept of the signed-in account's first run (C131): the step
   * it was on, or that it ended. `none` when nothing was kept for this account
   * or the record could not be read.
   */
  progress:
    | { kind: "loading" }
    | { kind: "none" }
    | { kind: "finished" }
    | { kind: "in_progress"; step: FirstRunStep };
  /**
   * The app already made this decision this run, from the connectors and the
   * first run's record. A chat app unlinked later, in Settings, does not send
   * the person back to the first run.
   */
  linkedChecked: boolean;
};

/** `wait`: not known yet, so the app shows nothing rather than the wrong screen. */
export type Entry =
  { kind: "wait" } | { kind: "stay" } | { kind: "go"; path: string };

/**
 * Whether the app opens the first run. Signed out means the welcome screen,
 * at any time. Signed in, the record the phone kept decides (C131): a first
 * run under way resumes on the step it was on, so a killed app opens the
 * screen it was killed on and skips none of them; a finished one opens Chats.
 * A phone with no record of this account (it signed in before the app kept
 * one, or the record could not be read) goes by what is linked: a chat app
 * linked opens Chats, none starts at "How It Works". When the session, or what
 * the decision needs, is not read yet the answer is to wait.
 */
export function decideEntry(input: r<EntryInput>): Entry {
  if (
    input.inFirstRun ||
    input.session === "unconfigured" ||
    input.session === "unreadable"
  )
    return { kind: "stay" };
  if (input.session === "none" || input.account === "signed_out")
    return { kind: "go", path: FIRST_RUN_ENTRY };
  if (input.session === "unknown") return { kind: "wait" };
  if (input.linkedChecked) return { kind: "stay" };
  switch (input.progress.kind) {
    case "loading":
      return { kind: "wait" };
    case "in_progress":
      return { kind: "go", path: pathOfStep(input.progress.step) };
    case "finished":
      return { kind: "stay" };
    case "none":
      break;
  }
  if (input.linked === "loading") return { kind: "wait" };
  return input.linked === "none"
    ? { kind: "go", path: HOW_IT_WORKS_ENTRY }
    : { kind: "stay" };
}

/**
 * What the first run's record says about the account. A record of another
 * account is none; one read while the account is not known yet (the app
 * started offline) is trusted. A local database that cannot be opened keeps no
 * record, so it reads as none.
 */
export function entryProgress(
  unreadable: boolean,
  snapshot: r<FirstRunSnapshot>,
  owner: string | null,
): EntryInput["progress"] {
  if (unreadable) return { kind: "none" };
  if (!snapshot.loaded) return { kind: "loading" };
  const record = snapshot.record;
  if (record === null || (owner !== null && record.owner !== owner))
    return { kind: "none" };
  return record.finished
    ? { kind: "finished" }
    : { kind: "in_progress", step: record.currentStep };
}

/** What the link inventory says about a linked chat app, for the entry rule. */
export function linkedState(
  inventory: InventoryState,
  linkedCount: number,
): EntryInput["linked"] {
  if (linkedCount > 0) return "some";
  return inventory === "ready" ? "none" : inventory;
}

/**
 * Whether the first run is under way on this phone, and whether the app has
 * already made its entry decision this run. Held outside the screens
 * so a screen opened later (link a chat app from Settings) knows whether it is
 * part of the first run.
 */
class FirstRunProgress {
  #active = false;
  #linkedChecked = false;
  readonly #listeners = new Set<() => void>();
  readonly #finishListeners = new Set<
    (endedAt: RecordedStep | undefined) => void
  >();

  readonly isActive = (): boolean => this.#active;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  #set(active: boolean): void {
    if (this.#active === active) return;
    this.#active = active;
    for (const listener of this.#listeners) listener();
  }

  /** The person is in the first run: signed out, or sent to "Link Your Chat Apps". */
  begin(): void {
    this.#set(true);
  }

  /**
   * The first run ended: the person opened the app, or went on to create a Space (`endedAt` is then
   * "first-space", which the record keeps so the new Space can show the first run's notice, C134).
   */
  finish(endedAt?: RecordedStep): void {
    this.#set(false);
    for (const listener of this.#finishListeners) listener(endedAt);
  }

  /** Hears every end of the first run, even when none was under way (a sign-in that needs none). */
  readonly onFinish = (
    listener: (endedAt: RecordedStep | undefined) => void,
  ): (() => void) => {
    this.#finishListeners.add(listener);
    return () => {
      this.#finishListeners.delete(listener);
    };
  };

  /** Marks the entry decision as made for this run of the app. */
  markLinkedChecked(): void {
    this.#linkedChecked = true;
  }

  get linkedChecked(): boolean {
    return this.#linkedChecked;
  }
}

export const firstRun = new FirstRunProgress();

/** The first page's recap of what the person set up: "3 chat apps linked". */
export function linkedChatAppsText(count: number): string {
  return `${countText(count, "chat app")} linked`;
}
