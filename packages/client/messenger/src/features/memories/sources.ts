import { NATIVE_PAGE_MAX } from "@common/contracts/limits";
import type {
  ReadTimelineResponse,
  TimelineEvent,
} from "@common/contracts/native/read-model";
import { queryOptions } from "@tanstack/react-query";
import { SOURCE_LOOKUP_PAGES_MAX, SOURCE_SNIPPET_MAX } from "../../limits";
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

/** What this phone knows about the messages a memory cites. */
export type SourceLookup = {
  readonly found: ReadonlyMap<string, SourceMessage>;
  /**
   * Every cited message was found, or the whole chat was read: a cited
   * message not found is then no longer on this phone.
   */
  readonly complete: boolean;
};

/** How one cited message stands on this phone. */
type SourceState =
  | { readonly kind: "present"; readonly message: SourceMessage }
  /** The whole chat was read and the message is not in it. */
  | { readonly kind: "deleted" }
  /** The read stopped before it reached the message. */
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
 * Finds the cited messages by reading the chat's timeline back from its
 * newest message, a native page at a time, until every one is found, the
 * chat ends, or `SOURCE_LOOKUP_PAGES_MAX` pages were read. Only the cited
 * messages are kept, so a long chat costs reads and no memory. A message the
 * source removed counts as gone.
 */
async function findSourceMessages(
  readPage: (beforeSeq: string | null) => Promise<ReadTimelineResponse>,
  wanted: ReadonlySet<string>,
  signal?: AbortSignal,
): Promise<SourceLookup> {
  const found = new Map<string, SourceMessage>();
  let before: string | null = null;
  for (let pages = 0; pages < SOURCE_LOOKUP_PAGES_MAX; pages += 1) {
    signal?.throwIfAborted();
    const page = await readPage(before);
    for (const event of page.events)
      if (
        wanted.has(event.messageId) &&
        !event.removed &&
        !found.has(event.messageId)
      )
        found.set(event.messageId, {
          senderId: event.senderId,
          snippet: snippetOf(event),
        });
    before = page.nextBeforeSeq;
    if (before === null || found.size === wanted.size)
      return { found, complete: true };
  }
  return { found, complete: false };
}

/** How one cited message stands, given what the lookup found. */
function sourceState(
  citation: r<Citation>,
  lookup: r<SourceLookup>,
): SourceState {
  const message = lookup.found.get(citation.sourceMessageId);
  if (message !== undefined) return { kind: "present", message };
  return lookup.complete ? { kind: "deleted" } : { kind: "unchecked" };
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
        (beforeSeq: string | null) =>
          readModel.bridge.readTimeline({
            network: connection.network,
            connectionId: connection.connectionId,
            generation: connection.generation,
            chatKey,
            limit: NATIVE_PAGE_MAX,
            ...(beforeSeq === null ? {} : { beforeSeq }),
          }),
        new Set(sourceMessageIds),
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
