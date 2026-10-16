import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { ReactNode } from "react";
import type { Rect } from "../../ui/components/popoverPlacement";

/**
 * One long press on a bubble: the message, where its bubble is on screen, and
 * a way to draw a copy of the bubble, which the menu lifts.
 */
export type MenuPress = {
  readonly event: r<TimelineEvent>;
  readonly mine: boolean;
  /** The bubble's box in window coordinates when it was pressed. */
  readonly rect: Rect;
  /** Where incoming bubbles start in their row: after the avatar column in a group. */
  readonly indent: number;
  readonly lift: () => ReactNode;
};

/**
 * What the long-press menu offers for a message. Reply, Copy and Remember this
 * only: the connectors have no call to react, forward, delete for the user or
 * read a message's receipts (the native bridge sends messages and attachments
 * and nothing else), so the reaction row, Forward, Message info and Delete for
 * me are not offered rather than offered and failing (AP-23).
 */
export type MenuAction = "reply" | "copy" | "remember";

export type MenuCapabilities = {
  /** The chat takes replies (the runtime's read of its room features, M15), so a reply can be written. */
  readonly canReply: boolean;
  /** A signed-in account can ask for a memory. */
  readonly canRemember: boolean;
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
  if (hasText) actions.push("copy");
  if (can.canRemember && hasText) actions.push("remember");
  return actions;
}

export type MenuPlacementInput = {
  rect: Rect;
  mine: boolean;
  /** The lifted bubble, the menu and the Memories group together; 0 until measured. */
  stackHeight: number;
  window: { width: number; height: number };
  insets: { top: number; bottom: number };
  /** The room kept to the window's edges. */
  margin: number;
  /** The width the menu would like. */
  width: number;
};

export type MenuPlacement = {
  /** Where the stack starts: the bubble's own top, lifted only as far as the stack needs to fit. */
  top: number;
  /** The menu lines up with the bubble's side: left edge for incoming, right edge for the user's own. */
  menuLeft: number;
  menuWidth: number;
};

function clamp(value: number, low: number, high: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

/**
 * Where the stack of the lifted bubble and its menus goes: the bubble stays
 * where it is, unless the stack would run off the bottom, when all of it moves
 * up; and the menu keeps to the window's sides.
 */
export function placeMenu(input: r<MenuPlacementInput>): MenuPlacement {
  const { rect, window, insets, margin } = input;
  const menuWidth = Math.min(input.width, window.width - 2 * margin);
  const wanted = input.mine ? rect.x + rect.width - menuWidth : rect.x;
  return {
    top: clamp(
      rect.y,
      insets.top + margin,
      window.height - insets.bottom - margin - input.stackHeight,
    ),
    menuLeft: clamp(wanted, margin, window.width - margin - menuWidth),
    menuWidth,
  };
}
