import type { TimelineEvent } from "@common/contracts/native/read-model";
import { BUBBLE_STACK_GAP_MS } from "../../limits";
import {
  corners,
  innerCorners,
  type Corner,
  type CornerRadii,
} from "../../ui/theme/radius";
import type { Radii } from "../../ui/theme/scale";
import { dayLabel } from "../chats/format";

/** A bubble, a photo and the suggestion card are at most this wide: 78% of the row. */
export const BUBBLE_WIDTH = "78%";
const BUBBLE_SHARE = 0.78;

/**
 * A bubble's width in points, for a bubble drawn inside a native view (the iOS
 * context menu's host), which sizes to its content and so has no parent width
 * to take 78% of. It is the room the row leaves the bubble, the window less the
 * list's side padding twice and the avatar column of an incoming bubble in a
 * group, times 78%, whole points. It follows the window, so a rotation draws it
 * again.
 */
export function bubbleBudget(input: {
  readonly windowWidth: number;
  /** The list's padding on each side. */
  readonly sidePadding: number;
  /** The room the sender's avatar takes beside an incoming bubble in a group; 0 elsewhere. */
  readonly avatarColumn: number;
}): number {
  const room = input.windowWidth - 2 * input.sidePadding - input.avatarColumn;
  return Math.floor(Math.max(0, room) * BUBBLE_SHARE);
}

/** Where a bubble sits in a run of one sender's bubbles. */
export type StackPosition = "single" | "first" | "middle" | "last";

/** The space above a bubble: inside a run, and between runs. */
const RUN_GAP = 2;
const BETWEEN_RUNS_GAP = 8;

/** A sender's side: incoming bubbles are on the left, the user's own on the right. */
type Side = "left" | "right";

/**
 * The corners of a bubble. Outer corners are `bubble` (18). A corner that
 * touches a neighbouring bubble of the same sender is `bubbleTight` (6), and
 * so is a single bubble's tail corner at the bottom, on the sender's side.
 * The last bubble of a run has no tail: only its top touches.
 */
export function bubbleCorners(
  position: StackPosition,
  mine: boolean,
  radius: r<Pick<Radii, "bubble" | "bubbleTight">>,
): CornerRadii {
  const side: Side = mine ? "right" : "left";
  const touchesAbove = position === "middle" || position === "last";
  const touchesBelow = position !== "last";
  const edge = (above: boolean): number =>
    (above ? touchesAbove : touchesBelow) ? radius.bubbleTight : radius.bubble;
  const outer = corners(radius.bubble);
  return side === "left"
    ? { ...outer, topLeft: edge(true), bottomLeft: edge(false) }
    : { ...outer, topRight: edge(true), bottomRight: edge(false) };
}

/** A photo sits this far inside its bubble, and its corners that are not at the bubble's edge are this round. */
export const PHOTO_INSET = 3;
const PHOTO_INNER_RADIUS = 8;

/**
 * The corners of a photo inside its bubble. A corner at the bubble's edge is
 * concentric with it (the bubble's radius less the inset: 15 for 18, 3 for 6);
 * one under the name or quote, or above a caption, is 8.
 */
export function photoCorners(
  bubble: r<CornerRadii>,
  neighbours: r<{ above: boolean; below: boolean }>,
): CornerRadii {
  const shared: Corner[] = [
    ...(neighbours.above ? [] : (["topLeft", "topRight"] as const)),
    ...(neighbours.below ? [] : (["bottomRight", "bottomLeft"] as const)),
  ];
  return innerCorners(bubble, PHOTO_INSET, shared, PHOTO_INNER_RADIUS);
}

/** Whether two messages belong to one run: one sender, one day, close in time. */
function joins(before: r<TimelineEvent>, after: r<TimelineEvent>): boolean {
  if (before.senderId !== after.senderId) return false;
  const first = new Date(before.sentAt);
  const second = new Date(after.sentAt);
  if (Number.isNaN(first.getTime()) || Number.isNaN(second.getTime()))
    return false;
  return (
    first.toDateString() === second.toDateString() &&
    second.getTime() - first.getTime() <= BUBBLE_STACK_GAP_MS
  );
}

function positionOf(fromPrevious: boolean, toNext: boolean): StackPosition {
  if (fromPrevious) return toNext ? "middle" : "last";
  return toNext ? "first" : "single";
}

export type MessageRow = {
  kind: "message";
  /** The message's local sequence: unique in the chat, and the row's key. */
  key: string;
  event: r<TimelineEvent>;
  mine: boolean;
  position: StackPosition;
  /** The sender's name goes above this bubble: the first of an incoming run in a group chat. */
  showName: boolean;
  /** The 36 pt avatar beside the run: on its last bubble; the others keep its place empty. */
  avatar: "shown" | "kept" | "none";
  /** The room above the row. */
  gap: number;
};

type DayRow = { kind: "day"; key: string; label: string };

export type TimelineRow = MessageRow | DayRow;

/**
 * Whether the loaded messages come from two or more people besides the user.
 * The guess for a chat whose list row the read model has not given yet (one
 * opened from a search): a group where only one other person has spoken reads
 * as a direct chat until it is known (`kind`, M13).
 */
function speakersSuggestGroup(
  events: readonly r<TimelineEvent>[],
  ownId: string,
): boolean {
  const others = new Set<string>();
  for (const event of events) {
    if (event.senderId !== ownId) others.add(event.senderId);
    if (others.size > 1) return true;
  }
  return false;
}

/**
 * The timeline as rows, oldest first: a day label wherever the day changes,
 * and each message with its place in its run (which sets its corners), whether
 * it carries the sender's name, and whether the avatar sits beside it. `group`
 * is what the read model says the chat is (`kind`); null when its list row is
 * not known, and the speakers then say.
 */
export function timelineRows(
  events: readonly r<TimelineEvent>[],
  ownId: string,
  now: number,
  group: boolean | null,
): readonly TimelineRow[] {
  const inGroup = group ?? speakersSuggestGroup(events, ownId);
  const rows: TimelineRow[] = [];
  events.forEach((event: r<TimelineEvent>, index: number) => {
    const before = events[index - 1];
    const after = events[index + 1];
    const label = dayLabel(event.sentAt, now);
    const newDay =
      before === undefined ||
      new Date(before.sentAt).toDateString() !==
        new Date(event.sentAt).toDateString();
    if (newDay && label !== "")
      rows.push({ kind: "day", key: `day-${event.sequence}`, label });
    const fromPrevious =
      !newDay && before !== undefined && joins(before, event);
    const toNext = after !== undefined && joins(event, after);
    const mine = event.senderId === ownId;
    const incoming = !mine && inGroup;
    rows.push({
      kind: "message",
      key: event.sequence,
      event,
      mine,
      position: positionOf(fromPrevious, toNext),
      showName: incoming && !fromPrevious,
      avatar: !incoming ? "none" : toNext ? "kept" : "shown",
      gap: fromPrevious ? RUN_GAP : BETWEEN_RUNS_GAP,
    });
  });
  return rows;
}

/** Where a message's row is in the timeline's rows; -1 when it is not among them. */
export function messageRowIndex(
  rows: readonly r<TimelineRow>[],
  messageId: string,
): number {
  return rows.findIndex(
    (row: r<TimelineRow>) =>
      row.kind === "message" && row.event.messageId === messageId,
  );
}
