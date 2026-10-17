import type { GroupIcon } from "@common/contracts/http/group-icons";
import { InviteMember } from "@common/contracts/http/groups";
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
  emails: readonly string[];
  /** Whether to make the Space's invite link: the owner chose it, or marked someone to invite by it. */
  link: boolean;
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
  /** Addresses to invite once the Space exists. */
  emails: readonly string[];
  /**
   * Suggested people marked "Invited". The server knows no contact's address, so
   * they get the Space's invite link: it is made with the Space, and the Space
   * screen shares it.
   */
  contacts: ReadonlySet<string>;
  /** The owner wants the invite link; it can only exist once the Space does. */
  link: boolean;
  created: CreatedProgress | null;
};

export function emptyDraft(): GroupDraft {
  return {
    name: "",
    icon: null,
    all: false,
    keys: new Set(),
    emails: [],
    contacts: new Set(),
    link: false,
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

/** An address entered for an invitation, or why it was not added. */
export type EmailEntry =
  { kind: "added"; draft: GroupDraft } | { kind: "invalid" | "duplicate" };

/** Adds one address to invite once the Space exists. */
export function addEmail(draft: r<GroupDraft>, entered: string): EmailEntry {
  const email = entered.trim().toLowerCase();
  if (!InviteMember.allows({ email, role: "member" }))
    return { kind: "invalid" };
  if (draft.emails.includes(email)) return { kind: "duplicate" };
  return {
    kind: "added",
    draft: { ...draft, emails: [...draft.emails, email] },
  };
}

export function removeEmail(draft: r<GroupDraft>, email: string): GroupDraft {
  return {
    ...draft,
    emails: draft.emails.filter((kept: string) => kept !== email),
  };
}

/** A suggested person marked "Invited", or back again. */
export function toggleContact(
  draft: r<GroupDraft>,
  contactKey: string,
): GroupDraft {
  const contacts = new Set(draft.contacts);
  if (!contacts.delete(contactKey)) contacts.add(contactKey);
  return { ...draft, contacts };
}

/** How many people the step 3 list says are invited. */
export function invitedCount(draft: r<GroupDraft>): number {
  return draft.emails.length + draft.contacts.size;
}

/** "All chats", or "3 chats": what the subscription step says the Space holds. */
export function chatsSummary(draft: r<GroupDraft>): string {
  if (draft.all) return "All chats";
  const count = draft.keys.size;
  return `${String(count)} ${count === 1 ? "chat" : "chats"}`;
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
