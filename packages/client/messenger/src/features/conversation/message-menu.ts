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
 * What the long-press menu offers for a message, in its order: Reply,
 * Forward, Copy, Message info, Remember this, Star or Unstar. Only what the
 * connectors can carry out is offered (AP-23): reactions are their own row
 * above the message, and there is no Delete for me, which no connector
 * reports.
 */
export type MenuAction =
  "reply" | "forward" | "copy" | "info" | "remember" | "star" | "unstar";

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
  if (hasText) actions.push("copy");
  if (can.canInfo === true) actions.push("info");
  if (can.canRemember && hasText) actions.push("remember");
  if (can.stars !== undefined)
    actions.push(can.stars.starred ? "unstar" : "star");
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
