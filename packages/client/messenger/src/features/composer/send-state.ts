import type {
  ListSendsResponse,
  SendRecord,
} from "@common/contracts/native/send";
import type { SourceNetwork } from "@common/contracts/source";
import type { ComposerDraft } from "../../data/drafts";
import { networkLabel } from "../../lib/network";
import type { AccountState } from "../connections/account-status";
import type { DeliveryNote } from "./outbox";

/**
 * What the composer reports about the draft's latest send (messenger.md
 * U05): pending, confirmed, retryable failure, permanent failure and the
 * offline queue, plus a dispatched send whose outcome is unknown.
 */
export type SendState =
  | { kind: "none" }
  | { kind: "sending" }
  | { kind: "queued"; reason: QueuedReason }
  | { kind: "sent" }
  | { kind: "unknown" }
  | { kind: "not_sent"; refused: boolean; attachment?: true }
  | { kind: "failed" };

/**
 * Why a send that has not settled waits: it is with the runtime, the source
 * is not connected or the runtime could not be reached, or the platform
 * policy holds the account back (`slowed`: the source asked this phone to slow
 * down; `restricted`: the source banned the account or asked for a check).
 */
type QueuedReason =
  "waiting" | "offline" | "unreachable" | "slowed" | "restricted";

function waitingReason(
  note: DeliveryNote | null,
  account: AccountState | undefined,
): QueuedReason {
  if (account === "waiting") return "slowed";
  if (account === "restricted") return "restricted";
  if (note === "unavailable") return "offline";
  return note === "failed" ? "unreachable" : "waiting";
}

/**
 * The state of the draft's latest send. A finished send is reported until
 * the draft changes again after it. A send that waits says so with the
 * account's platform policy state, when it is held back (C130).
 */
export function sendState(
  draft: r<ComposerDraft>,
  note: DeliveryNote | null,
  account?: AccountState,
): SendState {
  const send = draft.send;
  if (send === undefined) return { kind: "none" };
  const outcome = send.outcome;
  if (outcome === undefined)
    return note === "sending"
      ? { kind: "sending" }
      : { kind: "queued", reason: waitingReason(note, account) };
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

/**
 * The draft's latest send has been handed over and has not settled, and the
 * person has not typed since: the field shows nothing, the message is the
 * send's now (a bubble from the tap), and its text stays in the draft until
 * the send settles, so a failure can give it back.
 */
export function inFlight(draft: r<ComposerDraft>): boolean {
  const send = draft.send;
  return (
    send !== undefined &&
    send.outcome === undefined &&
    draft.revision === send.draftRevision
  );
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
      if (state.reason === "slowed")
        return `${source} asked this phone to slow down. It sends when the wait ends.`;
      if (state.reason === "restricted")
        return `${source} limited this account. It sends when ${source} lifts it.`;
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
