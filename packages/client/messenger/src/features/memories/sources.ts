import { NATIVE_PAGE_MAX } from "@common/contracts/limits";
import type {
  ReadMessagesResponse,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import { queryOptions } from "@tanstack/react-query";
import { SOURCE_SNIPPET_MAX } from "../../limits";
import {
  readModelKeys,
  type ReadConnection,
  type ReadModel,
} from "../../native/read-model";
import { messageText } from "../chats/format";
import type { MemoryOwner } from "./results";
import type { Citation } from "./requests";

/** A message a memory cites that is still on this phone. */
type SourceMessage = {
  readonly senderId: string;
  /** The start of its text, for the one-line quote. */
  readonly snippet: string;
};

/**
 * What this phone knows about the messages a memory cites: those it found by
 * id. A cited message not found is not on this phone any more.
 */
export type SourceLookup = {
  readonly found: ReadonlyMap<string, SourceMessage>;
};

/** How one cited message stands on this phone. */
type SourceState =
  | { readonly kind: "present"; readonly message: SourceMessage }
  /** The phone looked the message up and it is not there: deleted, or removed by the source. */
  | { readonly kind: "deleted" }
  /** The phone could not look (no connection to read, or the read failed). */
  | { readonly kind: "unchecked" };

/** What a cited message's row shows beneath its chat. */
export type SourceDisplay =
  /** This phone is still looking for the message. */
  | { readonly kind: "checking" }
  | SourceState
  /** Another member's message: it stays on their phone, whatever they shared. */
  | { readonly kind: "other"; readonly owner: string };

/** One cited message, as the Sources sheet lists it. */
export type SourceEntry = {
  readonly key: string;
  readonly sentAt: string;
  /** Who sent the message, when this phone knows. */
  readonly sender: string | null;
  readonly display: SourceDisplay;
};

function snippetOf(event: r<TimelineEvent>): string {
  const text = messageText(event).replace(/\s+/gu, " ").trim();
  return text.length <= SOURCE_SNIPPET_MAX
    ? text
    : `${text.slice(0, SOURCE_SNIPPET_MAX).trimEnd()}…`;
}

/**
 * Finds the cited messages by id, a native page of ids to a read (M13). Only
 * the cited messages come back, so a long chat costs nothing. A message the
 * source removed counts as gone.
 */
async function findSourceMessages(
  readMessages: (ids: readonly string[]) => Promise<ReadMessagesResponse>,
  wanted: readonly string[],
  signal?: AbortSignal,
): Promise<SourceLookup> {
  const found = new Map<string, SourceMessage>();
  for (let start = 0; start < wanted.length; start += NATIVE_PAGE_MAX) {
    // React Native's AbortSignal has `aborted` but not `throwIfAborted`: calling it threw on every lookup.
    if (signal?.aborted === true)
      throw new Error("The source lookup was cancelled");
    const read = await readMessages(
      wanted.slice(start, start + NATIVE_PAGE_MAX),
    );
    for (const event of read.events)
      if (!event.removed && !found.has(event.messageId))
        found.set(event.messageId, {
          senderId: event.senderId,
          snippet: snippetOf(event),
        });
  }
  return { found };
}

/** How one cited message stands, given what the lookup found. */
function sourceState(
  citation: r<Citation>,
  lookup: r<SourceLookup>,
): SourceState {
  const message = lookup.found.get(citation.sourceMessageId);
  return message === undefined
    ? { kind: "deleted" }
    : { kind: "present", message };
}

/** The cited messages, newest first, as the Sources sheet lists them. */
function newestCitationsFirst(
  citations: readonly r<Citation>[],
): readonly r<Citation>[] {
  return [...citations].sort(
    (a: r<Citation>, b: r<Citation>) =>
      Date.parse(b.sentAt) - Date.parse(a.sentAt),
  );
}

/**
 * Where a memory's cited messages are found on this phone. The key sits
 * under the network's own, so unlinking a network forgets it; a change does
 * not refresh it, the sheet reads it when it opens.
 */
export function sourceLookupQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  chatKey: string,
  memoryId: string,
  sourceMessageIds: readonly string[],
) {
  return queryOptions({
    queryKey: [
      ...readModelKeys.ofNetwork(connection.network),
      connection.connectionId,
      connection.generation,
      "source-messages",
      chatKey,
      memoryId,
    ] as const,
    queryFn: ({ signal }) =>
      findSourceMessages(
        (messageIds: readonly string[]) =>
          readModel.bridge.readMessages({
            network: connection.network,
            connectionId: connection.connectionId,
            generation: connection.generation,
            chatKey,
            messageIds: [...messageIds],
          }),
        [...new Set(sourceMessageIds)],
        signal,
      ),
  });
}

/**
 * The Sources sheet's rows: the cited messages newest first, each as this
 * phone found it. Another member's sources show no text, since only they
 * can open them. While the phone is still looking, a row says so; when it
 * could not look, a row does not claim the message is gone.
 */
export function sourceEntries(
  citations: readonly r<Citation>[],
  owner: r<MemoryOwner>,
  read: r<{
    lookup: SourceLookup | null;
    pending: boolean;
    names: ReadonlyMap<string, string>;
  }>,
): readonly SourceEntry[] {
  return newestCitationsFirst(citations).map(
    (citation: r<Citation>): SourceEntry => {
      const base = { key: citation.sourceMessageId, sentAt: citation.sentAt };
      if (owner.kind === "shared")
        return {
          ...base,
          sender: owner.name,
          display: { kind: "other", owner: owner.name },
        };
      if (read.lookup === null)
        return {
          ...base,
          sender: null,
          display: { kind: read.pending ? "checking" : "unchecked" },
        };
      const state = sourceState(citation, read.lookup);
      return {
        ...base,
        sender:
          state.kind === "present"
            ? (read.names.get(state.message.senderId) ?? null)
            : null,
        display: state,
      };
    },
  );
}
