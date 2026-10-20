import type { GroupIcon } from "@common/contracts/http/group-icons";
import {
  STORE_PLAN_IDS,
  STORE_PLANS,
  type StorePlanId,
} from "@common/contracts/plans";
import { InvitationEmail } from "@common/contracts/http/groups";
import { type } from "arktype";
import { countText } from "../../lib/format";
import type { ChatIdentity } from "./registration";

/** How far the creation has got once the server made the Space (C46). */
export type CreatedProgress = {
  groupId: string;
  /** The chosen chats are shared with it. */
  selected: boolean;
  /** The chosen icon is stored on it. */
  icon: boolean;
  /** The addresses already invited, so a retry does not invite them twice. */
  invited: readonly string[];
  /** The invite link is made, so a retry does not make a second one. */
  link: boolean;
};

/**
 * What the person chose when they tapped Subscribe. The local database keeps it with the operation id until
 * the Space is finished, so a killed app carries on with the same Space and sends nothing twice (C131).
 */
export type SpaceChoices = {
  name: string;
  /** Select All: every chat, including chats linked later (C44). */
  all: boolean;
  /**
   * The chosen chats on this phone; the server learns them before it assigns them. With Select All they are
   * the chats loaded now, registered ahead of the creation but not kept: Select All needs no list.
   */
  chats: readonly r<ChatIdentity>[];
  /** The preset icon to store on the Space, or null for none. */
  icon: r<GroupIcon> | null;
  /** The addresses to invite once the Space exists (C137). */
  emails: readonly string[];
  /** The invite link's token the owner already shared, which the Space's link is made with; null when none. */
  linkToken: string | null;
};

/**
 * A Space being created: what the steps collect before Subscribe makes it.
 * It lives in memory. Once Subscribe starts the creation, the local database
 * keeps the choices and how far the creation got (C131); `created` only names
 * the Space this flow's retries carry on with.
 */
export type GroupDraft = {
  name: string;
  /** The preset icon chosen on the details step, stored once the Space exists. */
  icon: GroupIcon | null;
  /** Select All: every chat, including chats linked later (C44). */
  all: boolean;
  /** The chats picked one by one, while Select All is off. */
  keys: ReadonlySet<string>;
  /** Addresses to invite once the Space exists: they receive the invite when it is made (C137). */
  emails: readonly string[];
  /**
   * The invite link's token, made on the phone the first time the owner shares the link (C137), so the share
   * sheet opens before the Space exists; the Space's link is made with it. Null until then.
   */
  linkToken: string | null;
  /** The plan chosen on All Plans; null follows the plan that fits who was invited (`recommendedPlan`). */
  plan: StorePlanId | null;
  created: CreatedProgress | null;
};

export function emptyDraft(): GroupDraft {
  return {
    name: "",
    icon: null,
    all: false,
    keys: new Set(),
    emails: [],
    linkToken: null,
    plan: null,
    created: null,
  };
}

/** Whether a chat is chosen: Select All chooses every chat. */
export function isPicked(draft: r<GroupDraft>, chatKey: string): boolean {
  return draft.all || draft.keys.has(chatKey);
}

/**
 * A chat tapped on or off. Taking one off while Select All is on keeps the
 * other chats on this phone as a list, as the server's own change does (C55).
 */
export function togglePick(
  draft: r<GroupDraft>,
  chatKey: string,
  loaded: readonly string[],
): GroupDraft {
  if (draft.all)
    return {
      ...draft,
      all: false,
      keys: new Set(loaded.filter((key: string) => key !== chatKey)),
    };
  const keys = new Set(draft.keys);
  if (!keys.delete(chatKey)) keys.add(chatKey);
  return { ...draft, keys };
}

/** Select All on, which includes chats linked later, or off with nothing chosen. */
export function toggleAll(draft: r<GroupDraft>): GroupDraft {
  return { ...draft, all: !draft.all, keys: new Set() };
}

/** The chosen chats among those loaded, in the loaded order. */
export function pickedRows<T extends { readonly chatKey: string }>(
  draft: r<GroupDraft>,
  loaded: readonly T[],
): readonly T[] {
  return draft.all
    ? loaded
    : loaded.filter((row: T) => draft.keys.has(row.chatKey));
}

/** Step 1 asks for at least one chat. */
export function canContinueFromChats(draft: r<GroupDraft>): boolean {
  return draft.all || draft.keys.size > 0;
}

/** Step 2 asks for a name. */
export function canContinueFromDetails(draft: r<GroupDraft>): boolean {
  return draft.name.trim() !== "";
}

/** Subscribe needs what the first two steps asked for. */
function canCreate(draft: r<GroupDraft>): boolean {
  return canContinueFromChats(draft) && canContinueFromDetails(draft);
}

/** An address entered for an invite, or why it was not added. */
export type EmailEntry =
  | { kind: "added"; emails: readonly string[] }
  | { kind: "invalid" | "duplicate" };

/** Adds one address to a list of invites, normalised as the server stores it (`InvitationEmail`). */
export function addEmail(
  emails: readonly string[],
  entered: string,
): EmailEntry {
  const email = InvitationEmail(entered);
  if (email instanceof type.errors) return { kind: "invalid" };
  if (emails.includes(email)) return { kind: "duplicate" };
  return { kind: "added", emails: [...emails, email] };
}

/**
 * The seats the Space needs for who was invited (C134 seats include the owner): the owner, each address, and at
 * least one more person when the invite link was shared.
 */
export function seatsWanted(
  draft: r<Pick<GroupDraft, "emails" | "linkToken">>,
): number {
  return 1 + Math.max(draft.emails.length, draft.linkToken === null ? 0 : 1);
}

/** The smallest plan with a seat for everyone invited; the largest when none has (Enterprise is by contact). */
export function recommendedPlan(
  draft: r<Pick<GroupDraft, "emails" | "linkToken">>,
): StorePlanId {
  const wanted = seatsWanted(draft);
  return (
    STORE_PLAN_IDS.find((id) => STORE_PLANS[id].seats >= wanted) ?? "company"
  );
}

/** The plan the plan page offers: the one chosen on All Plans, else the one that fits who was invited. */
export function draftPlan(draft: r<GroupDraft>): StorePlanId {
  return draft.plan ?? recommendedPlan(draft);
}

/** "All chats", or "3 chats": what the subscription step says the Space holds. */
export function chatsSummary(draft: r<GroupDraft>): string {
  if (draft.all) return "All chats";
  const count = draft.keys.size;
  return countText(count, "chat");
}

/**
 * Whether Subscribe can run: an account, a name, chats, and, with Select All
 * (which shares every chat on this phone), every chat read from the phone.
 */
export function canSubscribe(
  draft: r<GroupDraft>,
  state: r<{ account: boolean; reading: "done" | "reading" | "failed" }>,
): boolean {
  if (!state.account || !canCreate(draft)) return false;
  return !draft.all || state.reading !== "reading";
}
