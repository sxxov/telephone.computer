import type { SendRecord } from "@common/contracts/native/send";
import { formatClock } from "../../lib/format";
import type { Radii } from "../../ui/theme/scale";
import { attachmentLabel } from "../composer/attachment";
import type { SendEntry } from "../composer/live-send";
import type { BubbleView } from "./bubble-view";
import { bubbleCorners, type StackPosition } from "./bubbles";

/**
 * How a send of the user's stands (U05): on its way, sent, sent but not
 * confirmed by the source (never sent again), not sent and worth another try,
 * or permanently not sent.
 */
export type SendMark =
  "sending" | "sent" | "unconfirmed" | "not_sent" | "failed";

/** What a mark says, for the line under a failed bubble and for screen readers. */
export const MARK_TEXT: Record<SendMark, string> = {
  sending: "Sending",
  sent: "Sent",
  unconfirmed: "Sent, not confirmed",
  not_sent: "Not sent",
  failed: "Couldn't send",
};

/** The mark of a saved send, from its status. */
function sendMark(record: r<Pick<SendRecord, "status">>): SendMark {
  switch (record.status) {
    case "queued":
      return "sending";
    case "source_confirmed":
      return "sent";
    case "outcome_unknown":
      return "unconfirmed";
    case "retryable_failure":
      return "not_sent";
    case "permanent_failure":
      return "failed";
  }
}

/** One saved send the chat does not show yet, as a row. */
export type SendRow = {
  key: string;
  /** The room above it: close under the send before it, or a run's gap above the first. */
  gap: "run" | "between";
  bubble: BubbleView;
  /** What it carries besides text: "Photo: lunch.jpg". */
  attachment: string | null;
  mark: SendMark;
  /** "Retry" is offered: the draft still holds this send, and may be sent again. */
  retry: boolean;
};

function positionAt(index: number, count: number): StackPosition {
  if (count === 1) return "single";
  if (index === 0) return "first";
  return index === count - 1 ? "last" : "middle";
}

/** The icon beside the time: the failures have none, they are told under the bubble. */
function statusOf(mark: SendMark): BubbleView["status"] {
  if (mark === "sending") return "sending";
  return mark === "sent" || mark === "unconfirmed" ? "sent" : null;
}

/**
 * The sends the chat does not show yet, oldest first, as bubbles of the user
 * stacked in one run. `retryable` says the composer's draft is the latest send
 * and can be sent again; only the newest not-sent row takes it.
 */
export function sendRows(
  records: readonly r<SendEntry>[],
  radius: r<Pick<Radii, "bubble" | "bubbleJoined">>,
  retryable: boolean,
): readonly SendRow[] {
  const last = records.length - 1;
  return records.map((record: r<SendEntry>, index: number) => {
    const mark = sendMark(record);
    const text =
      record.text === null || record.text === "" ? null : record.text;
    const attachment =
      record.attachment === undefined
        ? null
        : attachmentLabel(record.attachment);
    const time = formatClock(record.submittedAt);
    const bubble = {
      mine: true,
      corners: bubbleCorners(positionAt(index, records.length), true, radius),
      name: null,
      quote: null,
      text,
      removed: false,
      time,
      sentAt: Date.parse(record.submittedAt),
      edited: false,
      status: statusOf(mark),
      photo: false,
    };
    return {
      key: record.commandId,
      gap: index === 0 ? "between" : "run",
      bubble: {
        ...bubble,
        label: [text ?? attachment, time, MARK_TEXT[mark]]
          .filter((part: string | null) => part !== null && part !== "")
          .join(", "),
      },
      attachment,
      mark,
      retry: retryable && mark === "not_sent" && index === last,
    };
  });
}
