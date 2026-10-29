import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { SendRecord } from "@common/contracts/native/send";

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
export function sendMark(record: r<Pick<SendRecord, "status">>): SendMark {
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

/** A send that failed: the warning glyph and the line under its bubble. */
export function failed(mark: SendMark): boolean {
  return mark === "not_sent" || mark === "failed";
}

/**
 * A send of the user's the source has not echoed yet, as the timeline's row
 * for it (C150): the row sits at the end of the one list from the tap, keyed
 * by its command id, and becomes the confirmed message in that place when the
 * source echoes it.
 */
export type PendingSend = {
  readonly commandId: string;
  readonly mark: SendMark;
  /** What it carries besides text: "Photo: lunch.jpg". */
  readonly attachment: string | null;
  /** "Retry" is offered: the draft still holds this send, and may be sent again. */
  readonly retry: boolean;
  /** When the tap was, in epoch milliseconds: a send that is only just drawn rises from the composer. */
  readonly at: number;
  /** The loaded message a reply send quotes, which its bubble shows from the tap; null for a send that is no reply, or whose message is not loaded. */
  readonly quote: r<TimelineEvent> | null;
};
