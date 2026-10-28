import type {
  ListSendsResponse,
  SendRecord,
} from "@common/contracts/native/send";
import type { ComposerDraft } from "../../data/drafts";
import type { SendState } from "./send-state";

/** What the timeline needs of one send to draw its bubble: a saved record has all of it. */
export type SendEntry = Pick<
  SendRecord,
  "commandId" | "status" | "submittedAt" | "text" | "attachment"
>;

/**
 * The chat's latest send as this run knows it, until the runtime's list has
 * it: first as a send on its way (from the tap), then as the saved record.
 * `refused`: the runtime saved nothing, so the list never has it.
 */
export type LiveSend = { entry: r<SendEntry>; refused: boolean };

/** A send on its way, from what the draft (or its command) holds. */
export function pendingEntry(
  commandId: string,
  source: r<Pick<ComposerDraft, "text" | "attachment">>,
  submittedAt: string,
): SendEntry {
  const { attachment } = source;
  return {
    commandId,
    status: "queued",
    submittedAt,
    text: source.text,
    ...(attachment === undefined
      ? {}
      : {
          attachment:
            "file" in attachment
              ? { kind: attachment.file.kind, name: attachment.file.name }
              : { kind: "location" as const, name: null },
        }),
  };
}

/**
 * The sends to draw below the timeline, oldest first: the ones the runtime
 * lists and the chat does not show yet, then the live send while the runtime's
 * list lacks it. A send's bubble is the same row, keyed by its command id,
 * from the tap to its echo, so it never goes and comes back.
 *
 * A saved record the list lacks is bridged only when its bubble was already
 * drawn on its way (`drawn`): a chat opened later shows what the list has. A
 * refused send has no record: its bubble stays as a failure for as long as the
 * composer tells the refusal.
 */
export function withLiveSend(
  shown: readonly r<SendEntry>[],
  pages: readonly r<ListSendsResponse>[],
  live: r<LiveSend> | null,
  state: r<SendState>,
  drawn: string | null,
): readonly r<SendEntry>[] {
  if (live === null) return shown;
  const { entry } = live;
  const listed = pages.some((page: r<ListSendsResponse>) =>
    page.records.some(
      (record: r<SendRecord>) => record.commandId === entry.commandId,
    ),
  );
  if (listed) return shown;
  if (live.refused)
    return state.kind === "not_sent" && state.refused
      ? [...shown, { ...entry, status: "permanent_failure" }]
      : shown;
  return entry.status === "queued" || drawn === entry.commandId
    ? [...shown, entry]
    : shown;
}
