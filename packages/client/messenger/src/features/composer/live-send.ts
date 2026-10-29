import type { SendRecord } from "@common/contracts/native/send";
import type { ComposerDraft } from "../../data/drafts";

/** What the timeline needs of one send to draw its bubble: a saved record has all of it. */
export type SendEntry = Pick<
  SendRecord,
  "commandId" | "status" | "submittedAt" | "text" | "attachment"
> & {
  /** The message it replies to, from the tap: a send's bubble quotes it at once. */
  replyTo?: SendRecord["replyTo"];
};

/**
 * The chat's latest send as this run knows it, until the runtime's list has
 * it: first as a send on its way (from the tap), then as the saved record.
 * `refused`: the runtime saved nothing, so the list never has it.
 */
export type LiveSend = { entry: r<SendEntry>; refused: boolean };

/** A send on its way, from what the draft (or its command) holds. */
export function pendingEntry(
  commandId: string,
  source: r<Pick<ComposerDraft, "text" | "attachment" | "replyTo">>,
  submittedAt: string,
): SendEntry {
  const { attachment } = source;
  return {
    commandId,
    status: "queued",
    submittedAt,
    text: source.text,
    ...(source.replyTo === undefined
      ? {}
      : {
          replyTo: {
            messageId: source.replyTo.messageId,
            partId: source.replyTo.partId ?? null,
          },
        }),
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
