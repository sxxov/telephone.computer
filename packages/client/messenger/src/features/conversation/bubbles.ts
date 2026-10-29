import type { TimelineEvent } from "@common/contracts/native/read-model";
import { formatRelativeDay } from "../../lib/format";
import { BUBBLE_STACK_GAP_MS } from "../../limits";
import { corners, type CornerRadii } from "../../ui/theme/radius";
import type { Radii } from "../../ui/theme/scale";

/** Where a bubble sits in a run of one sender's bubbles. */
export type StackPosition = "single" | "first" | "middle" | "last";

/** The space above a bubble: inside a run, and between runs. */
const RUN_GAP = 2;
const BETWEEN_RUNS_GAP = 8;

/** A sender's side: incoming bubbles are on the left, the user's own on the right. */
type Side = "left" | "right";

/**
 * The corners of a bubble. Outer corners are `bubble` (18). A corner that
 * touches a neighbouring bubble of the same sender is `bubbleJoined` (6), and
 * so is the tail corner at the bottom, on the sender's side, of a single
 * bubble and of the last of a run (AD0-47, as Messages and WhatsApp draw it):
 * on the sender's side the bottom corner is always tight.
 */
export function bubbleCorners(
  position: StackPosition,
  mine: boolean,
  radius: r<Pick<Radii, "bubble" | "bubbleJoined">>,
): CornerRadii {
  const side: Side = mine ? "right" : "left";
  const touchesAbove = position === "middle" || position === "last";
  // Below, a bubble touches the next of its run or carries the tail.
  const edge = (above: boolean): number =>
    !above || touchesAbove ? radius.bubbleJoined : radius.bubble;
  const outer = corners(radius.bubble);
  return side === "left"
    ? { ...outer, topLeft: edge(true), bottomLeft: edge(false) }
    : { ...outer, topRight: edge(true), bottomRight: edge(false) };
}

/**
 * Whether a message is the user's own: sent from this phone or from another of their devices. The source says so
 * (`fromMe`); a sender id equal to the account's would miss a message the source names by another of the user's ids (C150).
 */
export function isMine(event: r<Pick<TimelineEvent, "fromMe">>): boolean {
  return event.fromMe;
}

/** Whether two messages are from one sender: the user's own are one sender whatever id the source named. */
function sameSender(
  before: r<TimelineEvent>,
  after: r<TimelineEvent>,
): boolean {
  if (isMine(before) || isMine(after)) return isMine(before) && isMine(after);
  return before.senderId === after.senderId;
}

/** Whether two messages belong to one run: one sender, one day, close in time. */
function joins(before: r<TimelineEvent>, after: r<TimelineEvent>): boolean {
  if (!sameSender(before, after)) return false;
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
function speakersSuggestGroup(events: readonly r<TimelineEvent>[]): boolean {
  const others = new Set<string>();
  for (const event of events) {
    if (!isMine(event)) others.add(event.senderId);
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
  now: number,
  group: boolean | null,
): readonly TimelineRow[] {
  const inGroup = group ?? speakersSuggestGroup(events);
  const rows: TimelineRow[] = [];
  events.forEach((event: r<TimelineEvent>, index: number) => {
    const before = events[index - 1];
    const after = events[index + 1];
    const label = formatRelativeDay(event.sentAt, { now });
    const newDay =
      before === undefined ||
      new Date(before.sentAt).toDateString() !==
        new Date(event.sentAt).toDateString();
    if (newDay && label !== "")
      rows.push({ kind: "day", key: `day-${event.sequence}`, label });
    const fromPrevious =
      !newDay && before !== undefined && joins(before, event);
    const toNext = after !== undefined && joins(event, after);
    const mine = isMine(event);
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
