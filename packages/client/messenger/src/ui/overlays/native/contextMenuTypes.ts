import type { MenuItem } from "../../primitives/vocabulary";

// What a context menu offers, as plain types: a feature's logic describes its
// menu with them without importing a component.

/** One reaction of the palette. */
export type ReactionOption = {
  /** The reaction itself. */
  emoji: string;
  /** Its name: "Thumbs up". */
  label: string;
  /** What a screen reader says: "React with Thumbs up", or "Remove Thumbs up reaction" on the picked one. */
  accessibilityLabel: string;
  /** The person's own reaction to the message. */
  picked?: boolean;
};

/** The reactions a message's menu offers above its actions. */
export type ContextReactions = {
  /** The palette's name for a screen reader: "Reactions". */
  label: string;
  options: readonly ReactionOption[];
  onReact: (emoji: string) => void;
  /** Takes the person's reaction back; the item shows only when it is set (they may have reacted with an emoji outside the palette). */
  remove?: { label: string; onPress: () => void };
  /** The palette's last button, "+": opens the picker of every emoji, where the chat's source takes any (C150). */
  more?: { label: string; onPress: () => void };
};

/** An item of a section; `detail` is its second line (whose a memory is). */
export type ContextItem = MenuItem & { detail?: string };

/** A titled group of items after the actions: the message's memories. */
export type ContextSection = {
  key: string;
  title: string;
  items: readonly ContextItem[];
};

/** What a context menu offers, whichever renderer draws it. */
export type ContextOffer = {
  items: readonly MenuItem[];
  reactions?: ContextReactions | undefined;
  sections?: readonly ContextSection[] | undefined;
  onSelect: (key: string) => void;
};
