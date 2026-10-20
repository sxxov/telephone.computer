import type { TimelineEvent } from "@common/contracts/native/read-model";
import { mediaLabel } from "../media/labels";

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
