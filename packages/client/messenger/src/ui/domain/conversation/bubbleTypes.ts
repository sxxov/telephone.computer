import { CONVERSATION } from "../../theme/conversation";
import {
  innerCorners,
  type Corner,
  type CornerRadii,
} from "../../theme/radius";

/**
 * The quoted message of a reply: who said it and a line of it, or that it is out of reach. A sender of `null` is a name still
 * being read: its line is a placeholder, never the sender's source id (C146). `pending` is the quoted message itself still
 * being read from the phone: two placeholder lines in the full quote's own box, so the box keeps its height when the quote
 * arrives (V20); `earlier` is a message the phone does not have, which no read changes.
 */
export type Quote =
  | { kind: "quote"; sender: string | null; text: string }
  | { kind: "pending" }
  | { kind: "earlier" };

/**
 * The mark beside the time of the user's own message (C150): on its way, sent, delivered to the person or read by them
 * (everyone, in a group), as the source reports it.
 */
export type BubbleStatus = "sending" | "sent" | "delivered" | "read";

/**
 * The sender's name line above a bubble. `pending` is a name still being read (the sender's profile is out): the line is a
 * placeholder at the line's own height, and never the sender's source id (C146).
 */
export type BubbleName =
  | { text: string; note: string | null; pending?: undefined }
  | { text: ""; note: null; pending: true };

/** What a bubble shows. Failed and unconfirmed sends are told under the bubble, not in it. */
export type BubbleView = {
  mine: boolean;
  corners: CornerRadii;
  name: BubbleName | null;
  quote: Quote | null;
  /** The message's text or caption; null when an attachment says it all. */
  text: string | null;
  /** Removed: the text is the notice, not the message. */
  removed: boolean;
  time: string;
  /** When it was sent, in epoch milliseconds: the year of a date in its text that has none. */
  sentAt: number;
  edited: boolean;
  status: BubbleStatus | null;
  /** A photo fills the bubble at the message width, with the time on it when there is no caption. */
  photo: boolean;
  /** What a screen reader says for the whole bubble. */
  label: string;
};

/** The frame a message's attachment fills: its corners, and the time drawn on a bare photo. */
export type PhotoFrame = {
  corners: CornerRadii;
  /** The time in a pill on the photo's corner; null when a caption carries it. */
  pill: string | null;
};

/** Which line of a bubble keeps room for the memory sparkle at its top-right. */
export type SparkleRoom = "name" | "quote" | "text" | "none";

/**
 * Where a bubble keeps room for its sparkle: on the name line, else beside the
 * quote, else on the text's line; a bare photo carries it on the photo.
 */
export function sparkleRoom(
  view: r<Pick<BubbleView, "name" | "quote" | "text" | "photo">>,
  sparkle: boolean,
): SparkleRoom {
  if (!sparkle) return "none";
  if (view.name !== null) return "name";
  if (view.quote !== null) return "quote";
  return view.photo ? "none" : "text";
}

/**
 * The corners of a photo inside its bubble. A corner at the bubble's edge is
 * concentric with it (the bubble's radius less the inset); one under the name
 * or quote, or above a caption, is the photo's inner radius.
 */
export function photoCorners(
  bubble: r<CornerRadii>,
  neighbours: r<{ above: boolean; below: boolean }>,
): CornerRadii {
  const shared: Corner[] = [
    ...(neighbours.above ? [] : (["topLeft", "topRight"] as const)),
    ...(neighbours.below ? [] : (["bottomRight", "bottomLeft"] as const)),
  ];
  const { photoInset, photoInnerRadius } = CONVERSATION.bubble;
  return innerCorners(bubble, photoInset, shared, photoInnerRadius);
}
