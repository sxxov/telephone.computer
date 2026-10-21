import type {
  Profile,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import { formatClock } from "../../lib/format";
import { labelMain, senderLabel } from "../../lib/names";
import type { Radii } from "../../ui/theme/scale";
import { messageText } from "../chats/format";
import { bubbleCorners, type MessageRow } from "./bubbles";
import type { Replies } from "./replies";
import type {
  BubbleView,
  Quote,
} from "../../ui/domain/conversation/bubbleTypes";

export type { BubbleView } from "../../ui/domain/conversation/bubbleTypes";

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
