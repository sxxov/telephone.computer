import type { ReadChatFeaturesResponse } from "@common/contracts/native/chat-features";
import type { ReactionCount } from "@common/contracts/native/message-actions";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import { MENU_MEMORIES_SHOWN } from "../../limits";
import type { IconName } from "../../ui/icons";
import type { MessageMemories } from "../memories/actions";
import { forwardable } from "./forward";
import { memoryEntries, type MemoryEntry } from "./memory-marks";
import {
  ownReaction,
  plainEmoji,
  reactionChoices,
  type ReactionChoice,
} from "./reactions";

/**
 * One long press on a bubble on Android: the message, which selection mode
 * selects. On iOS the system's context menu belongs to the bubble itself, so
 * nothing is pressed into the conversation.
 */
export type MenuPress = {
  readonly event: r<TimelineEvent>;
  readonly mine: boolean;
};

/**
 * What the long-press menu offers for a message, in its order: Reply,
 * Forward, Copy, Select text, Message info, Remember this, Star or Unstar. Only what the
 * connectors can carry out is offered (AP-23): reactions are their own palette
 * above the actions, and there is no Delete for me, which no connector
 * reports.
 */
export type MenuAction =
  | "reply"
  | "forward"
  | "copy"
  | "select"
  | "info"
  | "remember"
  | "star"
  | "unstar";

export type MenuCapabilities = {
  /** The chat takes replies (the runtime's read of its room features, M15), so a reply can be written. */
  readonly canReply: boolean;
  /** A signed-in account can ask for a memory. */
  readonly canRemember: boolean;
  /** The message has words or a file to send to another chat (M14). */
  readonly canForward?: boolean;
  /** The chat reports receipts and the message is the account's own, so who read it can be shown (M14). */
  readonly canInfo?: boolean;
  /** The chat's source takes stars (M14), and whether this message is starred. */
  readonly stars?: { readonly starred: boolean };
};

/** The actions for a message, in the order the menu lists them. */
export function menuActions(
  event: r<TimelineEvent>,
  can: r<MenuCapabilities>,
): readonly MenuAction[] {
  if (event.removed) return [];
  const actions: MenuAction[] = [];
  const hasText = event.text.trim() !== "";
  if (can.canReply) actions.push("reply");
  if (can.canForward === true) actions.push("forward");
  if (hasText) actions.push("copy", "select");
  if (can.canInfo === true) actions.push("info");
  if (can.canRemember && hasText) actions.push("remember");
  if (can.stars !== undefined)
    actions.push(can.stars.starred ? "unstar" : "star");
  return actions;
}

/**
 * The words and symbol of each action, on the iOS menu and the Android bar
 * alike. "Select text" opens the message's words to select a part of them
 * (the owner asked what a bare "Select" meant, C137). Remember this has the
 * kit's memory glyph, the owner's cloud (C137, AD0-33).
 */
export const ACTION_ITEMS: Readonly<
  Record<MenuAction, { readonly label: string; readonly icon: IconName }>
> = {
  reply: { label: "Reply", icon: "reply" },
  forward: { label: "Forward", icon: "forwardMessage" },
  copy: { label: "Copy", icon: "copy" },
  select: { label: "Select text", icon: "selectText" },
  info: { label: "Message info", icon: "info" },
  remember: { label: "Remember this", icon: "memory" },
  star: { label: "Star", icon: "star" },
  unstar: { label: "Unstar", icon: "star" },
};

/**
 * The actions Android shows on the selection bar itself, in its order (C137):
 * Copy, Forward and Remember this; Reply is in the overflow menu, since a
 * swipe on the message replies.
 */
export type BarAction = Extract<MenuAction, "copy" | "forward" | "remember">;
const BAR_ACTIONS: readonly BarAction[] = ["copy", "forward", "remember"];

/**
 * Android's selection bar: the most used actions as bar buttons, the rest, in
 * the menu's own order, behind the overflow.
 */
export function splitActions(actions: readonly MenuAction[]): {
  readonly bar: readonly BarAction[];
  readonly overflow: readonly MenuAction[];
} {
  const onBar: readonly MenuAction[] = BAR_ACTIONS;
  return {
    bar: BAR_ACTIONS.filter((action: BarAction) => actions.includes(action)),
    overflow: actions.filter((action: MenuAction) => !onBar.includes(action)),
  };
}

/** What the selection bar's title says: how many messages are selected, as the number alone (C137). */
export function selectionTitle(count: number): string {
  return String(count);
}

type CapabilityInput = {
  event: TimelineEvent;
  /** The message is the account's own. */
  mine: boolean;
  canReply: boolean;
  /** A signed-in account can ask for a memory. */
  canRemember: boolean;
  features: ReadChatFeaturesResponse | null;
  starred: boolean;
};

/**
 * What the chat's source (M14) and the account allow for one message:
 * Message info for the account's own message, Star or Unstar where the source
 * takes stars, Forward for a message with words or a file.
 */
export function capabilitiesOf(input: r<CapabilityInput>): MenuCapabilities {
  return {
    canReply: input.canReply,
    canRemember: input.canRemember,
    canForward: forwardable(input.event),
    canInfo: input.features?.messageInfo === true && input.mine,
    ...(input.features?.star === true
      ? { stars: { starred: input.starred } }
      : {}),
  };
}

/** The reactions a message's menu offers, and what the account has reacted with. */
export type ReactionPalette = {
  readonly choices: readonly ReactionChoice[];
  /** The palette's own emoji for the account's reaction, which shows picked; null when it has none, or reacted with another emoji. */
  readonly selected: string | null;
  /** The account's reaction as the source keeps it, which "Remove reaction" takes back; null when it has none. */
  readonly own: string | null;
  /** The chat's source takes any emoji, so the palette ends with "+", which opens the picker of every emoji (C150). */
  readonly more: boolean;
};

/** The palette for a message: null when the chat's source takes no reactions, or the message is gone. */
export function reactionPalette(
  features: r<ReadChatFeaturesResponse> | null,
  counts: readonly r<ReactionCount>[],
  removed: boolean,
): ReactionPalette | null {
  const choices = reactionChoices(features?.reactions ?? null);
  if (removed || choices.length === 0) return null;
  const own = ownReaction(counts);
  const picked = choices.find(
    (choice: r<ReactionChoice>) =>
      own !== null && plainEmoji(choice.emoji) === plainEmoji(own),
  );
  return {
    choices,
    selected: picked?.emoji ?? null,
    own,
    more: features?.reactions?.allowed.length === 0,
  };
}

/** The message's memories as its menu lists them: the first few, and how many there are in all. */
export type MenuMemories = {
  readonly entries: readonly MemoryEntry[];
  readonly count: number;
};

/** The memories for a menu; null when there is no signed-in account, or the message has none. */
export function menuMemories(
  found: r<MessageMemories> | undefined,
  signedIn: boolean,
): MenuMemories | null {
  if (!signedIn || found === undefined || found.count <= 0) return null;
  return {
    entries: memoryEntries(found.memories, MENU_MEMORIES_SHOWN),
    count: found.count,
  };
}

/** What one message's menu offers and does; the same on both platforms (the iOS context menu, the Android selection bar). */
export type MessageMenu = {
  readonly actions: readonly MenuAction[];
  readonly palette: ReactionPalette | null;
  readonly memories: MenuMemories | null;
  readonly onAction: (action: MenuAction) => void;
  /** Reacts with an emoji of the palette. */
  readonly onReact: (emoji: string) => void;
  /** Takes the account's reaction back. */
  readonly onRemoveReaction: () => void;
  /** Opens the picker of every emoji for this message's reaction. */
  readonly onMoreReactions: () => void;
  readonly onOpenMemory: (id: string) => void;
  readonly onViewAllMemories: () => void;
  /** Opens the message's memories in their bottom sheet (Android's selection bar). */
  readonly onShowMemories: () => void;
};
