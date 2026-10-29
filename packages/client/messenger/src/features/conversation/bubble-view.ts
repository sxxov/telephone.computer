import type {
  Profile,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import { formatClock } from "../../lib/format";
import { labelMain, senderLabel } from "../../lib/names";
import type { Radii } from "../../ui/theme/scale";
import { messageText } from "../chats/format";
import { bubbleCorners, isMine, type MessageRow } from "./bubbles";
import type { Replies } from "./replies";
import type {
  BubbleView,
  Quote,
} from "../../ui/domain/conversation/bubbleTypes";

import type { BubbleName } from "../../ui/domain/conversation/bubbleTypes";

export type { BubbleView } from "../../ui/domain/conversation/bubbleTypes";

type ViewContext = {
  replies: Replies;
  senders: ReadonlyMap<string, r<Profile>>;
  /** The senders' profiles are still being read: a sender with none yet is a placeholder, not the short source id (C146). */
  sendersPending: boolean;
  /** The messages the replies quote are still being read: an unresolved quote is a placeholder, not "an earlier message" (V20). */
  quotesPending: boolean;
  radius: r<Pick<Radii, "bubble" | "bubbleJoined">>;
};

function quoteOf(
  event: r<TimelineEvent>,
  context: r<ViewContext>,
): Quote | null {
  if (event.replyTo === null) return null;
  const quoted = context.replies.targetOf.get(event.sequence);
  if (quoted === undefined)
    return context.quotesPending ? { kind: "pending" } : { kind: "earlier" };
  const profile = context.senders.get(quoted.senderId);
  const sender = isMine(quoted)
    ? "You"
    : profile === undefined && context.sendersPending
      ? null
      : labelMain(senderLabel(quoted.senderId, profile));
  return { kind: "quote", sender, text: messageText(quoted) };
}

/** A message's caption shows when it has text, or when nothing else says what it is. */
function caption(event: r<TimelineEvent>): string | null {
  const shown = event.text !== "" || event.removed || event.media === null;
  return shown ? messageText(event) : null;
}

const STATUS_WORDS: r<Record<NonNullable<BubbleView["status"]>, string>> = {
  sending: "Sending",
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
};

/** What a screen reader says: the sender, the message, the time, and for the user's own whether it went and was read. */
function spoken(view: r<Omit<BubbleView, "label">>, media: string): string {
  const parts = [
    view.name === null || view.name.pending === true ? null : view.name.text,
    view.text ?? media,
    view.time,
    view.status === null ? null : STATUS_WORDS[view.status],
  ];
  return parts.filter((part: string | null) => part !== null).join(", ");
}

/** The name line of a sender: their label, or the placeholder while their profile is being read. */
function nameOf(
  label: r<{ text: string; note: string | null }>,
  waiting: boolean,
): BubbleName {
  return waiting
    ? { text: "", note: null, pending: true }
    : { text: label.text, note: label.note };
}

/** One timeline message as its bubble shows it. */
export function bubbleView(
  row: r<MessageRow>,
  context: r<ViewContext>,
): BubbleView {
  const { event } = row;
  const profile = context.senders.get(event.senderId);
  const label = senderLabel(event.senderId, profile);
  const waiting = profile === undefined && context.sendersPending;
  const photo =
    event.media !== null && !event.removed && event.mediaKind === "image";
  const view = {
    mine: row.mine,
    corners: bubbleCorners(row.position, row.mine, context.radius),
    name: row.showName ? nameOf(label, waiting) : null,
    quote: quoteOf(event, context),
    text: caption(event),
    removed: event.removed,
    time: formatClock(event.sentAt),
    sentAt: Date.parse(event.sentAt),
    edited: event.edited,
    // The receipts the source reported; a message of the user's with none yet is sent (C150).
    status: row.mine ? (event.status ?? "sent") : null,
    photo,
  };
  return {
    ...view,
    label: spoken(view, photo ? "Photo" : messageText(event)),
  };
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
