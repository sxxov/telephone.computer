import type {
  ListSendsResponse,
  SendRecord,
} from "@common/contracts/native/send";
import type { SourceNetwork } from "@common/contracts/source";
import type { ComposerDraft } from "../../data/drafts";
import { networkLabel } from "../chats/format";
import type { DeliveryNote } from "./outbox";

/**
 * What the composer reports about the draft's latest send (messenger.md
 * U05): pending, confirmed, retryable failure, permanent failure and the
 * offline queue, plus a dispatched send whose outcome is unknown.
 */
export type SendState =
  | { kind: "none" }
  | { kind: "sending" }
  | { kind: "queued"; reason: "waiting" | "offline" | "unreachable" }
  | { kind: "sent" }
  | { kind: "unknown" }
  | { kind: "not_sent"; refused: boolean; attachment?: true }
  | { kind: "failed" };

function waitingReason(
  note: DeliveryNote | null,
): "waiting" | "offline" | "unreachable" {
  if (note === "unavailable") return "offline";
  return note === "failed" ? "unreachable" : "waiting";
}

/**
 * The state of the draft's latest send. A finished send is reported until
 * the draft changes again after it.
 */
export function sendState(
  draft: r<ComposerDraft>,
  note: DeliveryNote | null,
): SendState {
  const send = draft.send;
  if (send === undefined) return { kind: "none" };
  const outcome = send.outcome;
  if (outcome === undefined)
    return note === "sending"
      ? { kind: "sending" }
      : { kind: "queued", reason: waitingReason(note) };
  if (draft.revision > send.draftRevision + 1) return { kind: "none" };
  if (outcome.kind === "refused")
    return {
      kind: "not_sent",
      refused: true,
      ...(send.attachment === undefined ? {} : { attachment: true as const }),
    };
  switch (outcome.status) {
    case "source_confirmed":
      return { kind: "sent" };
    case "outcome_unknown":
      return { kind: "unknown" };
    case "retryable_failure":
      return { kind: "not_sent", refused: false };
    case "permanent_failure":
      return { kind: "failed" };
  }
}

/** The composer's line for a send state; null when there is nothing to say. */
export function sendStateText(
  state: r<SendState>,
  network: SourceNetwork,
): string | null {
  const source = networkLabel(network);
  switch (state.kind) {
    case "none":
      return null;
    case "sending":
      return "Sending…";
    case "queued":
      if (state.reason === "offline")
        return `Waiting for ${source} to connect. It sends then.`;
      return state.reason === "unreachable"
        ? `Could not reach ${source}. It sends when ${source} is back.`
        : "Waiting to send.";
    case "sent":
      return `Sent to ${source}.`;
    case "unknown":
      return `Sent, but ${source} did not confirm it. It was not sent again.`;
    case "not_sent":
      if (!state.refused) return "Not sent. Send again to retry.";
      return state.attachment === true
        ? "Not sent. This chat cannot take that file or place."
        : "Not sent. This chat or reply cannot take it.";
    case "failed":
      return `${source} could not send this message.`;
  }
}

/** A saved send's line under its text in the chat, before the echo shows. */
export function sendRecordText(
  record: r<SendRecord>,
  network: SourceNetwork,
): string {
  const source = networkLabel(network);
  switch (record.status) {
    case "queued":
      return record.dispatchStarted ? "Sending…" : "Waiting to send";
    case "source_confirmed":
      return `Sent to ${source}`;
    case "outcome_unknown":
      return "Sent, not confirmed · not sent again";
    case "retryable_failure":
      return "Not sent";
    case "permanent_failure":
      return "Could not be sent";
  }
}

/**
 * Sends the chat does not show yet: the timeline shows a send once the
 * source echoes it, and a removed echo is shown by the timeline alone.
 */
export function unshownSends(
  pages: readonly r<ListSendsResponse>[],
): readonly r<SendRecord>[] {
  return pages
    .flatMap((page: r<ListSendsResponse>) => page.records)
    .filter((record: r<SendRecord>) => record.text !== null)
    .reverse();
}
