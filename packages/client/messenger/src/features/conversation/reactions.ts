import type { ChatReactions } from "@common/contracts/native/chat-features";
import type { ReactionCount } from "@common/contracts/native/message-actions";

/** One reaction the long-press menu offers above a message (ui.md 3.3). */
export type ReactionChoice = {
  readonly emoji: string;
  /** What a screen reader says: "React with Love". */
  readonly label: string;
};

/** The six reactions of the menu, in its order. */
const CHOICES: readonly ReactionChoice[] = [
  { emoji: "❤️", label: "Love" },
  { emoji: "👍", label: "Thumbs up" },
  { emoji: "😂", label: "Laugh" },
  { emoji: "😮", label: "Surprised" },
  { emoji: "😢", label: "Sad" },
  { emoji: "‼️", label: "Emphasise" },
];

/**
 * An emoji without its variation selector, so the heart WhatsApp stores and
 * the heart the menu offers are one: sources keep a reaction with or without
 * the selector.
 */
export function plainEmoji(emoji: string): string {
  return emoji.replaceAll("️", "");
}

/**
 * The reactions the menu offers for a chat: none when the source takes none
 * (`null`), all six when it takes any emoji, else those of the six it allows.
 */
export function reactionChoices(
  reactions: r<ChatReactions> | null,
): readonly ReactionChoice[] {
  if (reactions === null) return [];
  if (reactions.allowed.length === 0) return CHOICES;
  const allowed = new Set(reactions.allowed.map(plainEmoji));
  return CHOICES.filter((choice: r<ReactionChoice>) =>
    allowed.has(plainEmoji(choice.emoji)),
  );
}

/** The emoji of the account's own reaction to a message, as the source keeps it; null when it has none. */
export function ownReaction(
  counts: readonly r<ReactionCount>[],
): string | null {
  return counts.find((count: r<ReactionCount>) => count.mine)?.emoji ?? null;
}

/**
 * What tapping an emoji asks of the source: taking the reaction back (null)
 * when it is the account's own already, else reacting with it.
 */
export function reactionRequest(
  emoji: string,
  own: string | null,
): string | null {
  return own !== null && plainEmoji(own) === plainEmoji(emoji) ? null : emoji;
}
