import type {
  Profile,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import { formatClock } from "../../lib/format";
import { labelMain, senderLabel } from "../../lib/names";
import type { CornerRadii } from "../../ui/theme/radius";
import type { Radii } from "../../ui/theme/scale";
import { messageText } from "../chats/format";
import { bubbleCorners, type MessageRow } from "./bubbles";
import type { Replies } from "./replies";

/** The quoted message of a reply: who said it and a line of it, or that it is out of reach. */
export type Quote =
  { kind: "quote"; sender: string; text: string } | { kind: "earlier" };

/** The mark beside the time of the user's own message: on its way, or sent. */
type BubbleStatus = "sending" | "sent";

/** The sender's name line above a bubble. `seed` keeps one colour for one person. */
export type BubbleName = { text: string; note: string | null; seed: string };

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

type ViewContext = {
  replies: Replies;
  senders: ReadonlyMap<string, r<Profile>>;
  ownId: string;
  radius: r<Pick<Radii, "bubble" | "bubbleTight">>;
};

function quoteOf(
  event: r<TimelineEvent>,
  context: r<ViewContext>,
): Quote | null {
  if (event.replyTo === null) return null;
  const quoted = context.replies.targetOf.get(event.sequence);
  if (quoted === undefined) return { kind: "earlier" };
  const sender =
    quoted.senderId === context.ownId
      ? "You"
      : labelMain(
          senderLabel(quoted.senderId, context.senders.get(quoted.senderId)),
        );
  return { kind: "quote", sender, text: messageText(quoted) };
}

/** A message's caption shows when it has text, or when nothing else says what it is. */
function caption(event: r<TimelineEvent>): string | null {
  const shown = event.text !== "" || event.removed || event.media === null;
  return shown ? messageText(event) : null;
}

/** What a screen reader says: the sender, the message, the time, and for the user's own whether it went. */
function spoken(view: r<Omit<BubbleView, "label">>, media: string): string {
  const parts = [
    view.name === null ? null : view.name.text,
    view.text ?? media,
    view.time,
    view.status === null ? null : view.status === "sent" ? "Sent" : "Sending",
  ];
  return parts.filter((part: string | null) => part !== null).join(", ");
}

/** One timeline message as its bubble shows it. */
export function bubbleView(
  row: r<MessageRow>,
  context: r<ViewContext>,
): BubbleView {
  const { event } = row;
  const label = senderLabel(
    event.senderId,
    context.senders.get(event.senderId),
  );
  const photo =
    event.media !== null && !event.removed && event.mediaKind === "image";
  const view = {
    mine: row.mine,
    corners: bubbleCorners(row.position, row.mine, context.radius),
    name: row.showName
      ? { text: label.text, note: label.note, seed: event.senderId }
      : null,
    quote: quoteOf(event, context),
    text: caption(event),
    removed: event.removed,
    time: formatClock(event.sentAt),
    sentAt: Date.parse(event.sentAt),
    edited: event.edited,
    status: row.mine ? ("sent" as const) : null,
    photo,
  };
  return {
    ...view,
    label: spoken(view, photo ? "Photo" : messageText(event)),
  };
}

/** Which line of a bubble shares its top-right with the memory sparkle, and so keeps room for it. */
export type Room = "name" | "quote" | "text" | "none";

/**
 * Where the sparkle's room is kept: the sender's name line, else the quote,
 * else the text. A photo with neither carries the sparkle on the photo, so no
 * line gives way; so does a bubble without a sparkle.
 */
export function sparkleRoom(view: r<BubbleView>, hasSparkle: boolean): Room {
  if (!hasSparkle) return "none";
  if (view.name !== null) return "name";
  if (view.quote !== null) return "quote";
  return view.photo ? "none" : "text";
}

/** How a bubble's memory sparkle is drawn (see `Sparkle`'s tones). */
export type SparkleTone = "tint" | "onBubble" | "onFixed";

/**
 * The sparkle's colour: the white of a fixed fill on a bare photo's dark pill
 * (the pill is dark whoever sent the photo), the bubble's own text colour on
 * the user's bubble, and the tint elsewhere.
 */
export function sparkleTone(view: r<BubbleView>): SparkleTone {
  if (view.photo && view.name === null && view.quote === null) return "onFixed";
  return view.mine ? "onBubble" : "tint";
}
