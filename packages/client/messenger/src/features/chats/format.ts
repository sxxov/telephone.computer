import { NATIVE_UNREAD_COUNT_MAX } from "@common/contracts/limits";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { SourceNetwork } from "@common/contracts/source";
import { mediaLabel } from "../media/labels";

const NETWORK_LABELS: Record<SourceNetwork, string> = {
  whatsapp: "WhatsApp",
  facebook_messenger: "Messenger",
  instagram: "Instagram",
};

export function networkLabel(network: SourceNetwork): string {
  return NETWORK_LABELS[network];
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/** "14:05" today, "3 Oct" this year, "3 Oct 2025" before; "" if unreadable. */
export function timeLabel(sentAt: string, now: number): string {
  const sent = new Date(sentAt);
  if (Number.isNaN(sent.getTime())) return "";
  const today = new Date(now);
  if (sent.toDateString() === today.toDateString())
    return `${String(sent.getHours()).padStart(2, "0")}:${String(sent.getMinutes()).padStart(2, "0")}`;
  const day = `${String(sent.getDate())} ${MONTHS[sent.getMonth()] ?? ""}`;
  return sent.getFullYear() === today.getFullYear()
    ? day
    : `${day} ${String(sent.getFullYear())}`;
}

/** What a message shows when its text is not the whole story. */
export function messageText(event: r<TimelineEvent>): string {
  if (event.removed) return "Message removed";
  if (event.text !== "") return event.text;
  return event.media === null
    ? "Message without text"
    : mediaLabel(event.mediaKind);
}

export function previewText(event: r<TimelineEvent> | null): string {
  return event === null ? "No messages yet" : messageText(event);
}

/** The native count stops at its cap, so the cap reads as "99+". */
export function unreadLabel(count: number): string {
  return count >= NATIVE_UNREAD_COUNT_MAX
    ? `${String(NATIVE_UNREAD_COUNT_MAX - 1)}+`
    : String(count);
}
