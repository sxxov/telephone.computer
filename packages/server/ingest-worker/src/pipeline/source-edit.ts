import { ORIGINAL_REVISION } from "@common/contracts/http/internal/commit";
import type { SourceMessageRef } from "@common/contracts/source";
import type { SourceMessageEvent } from "@common/contracts/ws/job-stream";
import type { AdmittedWindow } from "../validate-window";

type MessageEvent = Extract<SourceMessageEvent, { kind: "message" }>;

/** A window's messages as they stand at its last event. */
export type CurrentMessages = {
  /** The parts of every message still there, in stream order, each with its latest text. */
  readonly parts: readonly r<MessageEvent>[];
  /** A message's revision: its last edit's in the window, else the original. */
  revision(sourceMessageId: string): string;
};

function partKey(source: r<Pick<SourceMessageRef, "messageId" | "partId">>) {
  return JSON.stringify([source.messageId, source.partId ?? null]);
}

/**
 * Applies the window's edits and deletes to its messages (target §4.3): an
 * edit gives its message the edit's revision and its part the edit's text;
 * a message with a delete in the window is left out, since a deleted
 * message (or one with a deleted part) is never cited again. An edit or
 * delete of a message outside the window changes nothing here: the device
 * reports it as a source change of its own. Extraction and the commit's
 * source list both read the window through this, so a commit cites the
 * revision its memories were extracted from.
 */
export function currentMessages(window: r<AdmittedWindow>): CurrentMessages {
  const parts = new Map<string, r<MessageEvent>>();
  const messages = new Set<string>();
  const revisions = new Map<string, string>();
  const deleted = new Set<string>();
  for (const event of window.events) {
    if (event.kind === "message") {
      parts.set(partKey(event.source), event);
      messages.add(event.source.messageId);
    } else if (event.kind === "edit") {
      if (!messages.has(event.source.messageId)) continue;
      revisions.set(event.source.messageId, event.source.revisionId);
      const key = partKey(event.source);
      const part = parts.get(key);
      if (part !== undefined && event.text !== undefined)
        parts.set(key, { ...part, text: event.text });
    } else deleted.add(event.source.messageId);
  }
  return {
    parts: [...parts.values()].filter(
      (part) => !deleted.has(part.source.messageId),
    ),
    revision: (sourceMessageId) =>
      revisions.get(sourceMessageId) ?? ORIGINAL_REVISION,
  };
}
