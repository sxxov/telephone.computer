import type { LocalConnection } from "@common/contracts/connector";
import type { SearchMatch } from "@common/contracts/native/search";
import type { SourceNetwork } from "@common/contracts/source";
import type { ChatListRow } from "../chats/merge";

/** One connection's matches as loaded so far, in the native order. */
export interface ConnectionMatches {
  readonly connection: r<LocalConnection>;
  readonly matches: readonly r<SearchMatch>[];
  /** More pages follow the loaded ones. */
  readonly more: boolean;
}

/** One message in the results, with the network its chat is on. */
export interface SearchRow {
  readonly key: string;
  readonly network: SourceNetwork;
  /** The connection the match was read from, which reads its sender's profile and photo. */
  readonly connection?: r<LocalConnection>;
  readonly match: r<SearchMatch>;
  /** The chat as the phone lists it, when it is among the chats read so far: its row draws the chat's own photo (AD5-7). */
  readonly chat?: r<ChatListRow>;
}

export interface MergedMatches {
  readonly rows: readonly r<SearchRow>[];
  /** Indexes of the connections whose next page the results wait for. */
  readonly waiting: readonly number[];
}

function sentAt(match: r<SearchMatch>): number {
  const time = Date.parse(match.event.sentAt);
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

/**
 * Merges each connection's matches, newer messages first, keeping every
 * connection's own order. The merge stops where a connection with more pages
 * runs out, and reports which connections to read next.
 */
export function mergeMatches(
  streams: readonly r<ConnectionMatches>[],
): MergedMatches {
  const next = streams.map(() => 0);
  const rows: r<SearchRow>[] = [];
  // A page read again after a change can repeat a match already placed.
  const placed = new Set<string>();
  for (;;) {
    const waiting: number[] = [];
    let best = -1;
    let bestTime = Number.NEGATIVE_INFINITY;
    streams.forEach((stream: r<ConnectionMatches>, index: number) => {
      const head = stream.matches[next[index] ?? 0];
      if (head === undefined) {
        if (stream.more) waiting.push(index);
        return;
      }
      const time = sentAt(head);
      if (best < 0 || time > bestTime) [best, bestTime] = [index, time];
    });
    const stream = streams[best];
    const head = stream?.matches[next[best] ?? 0];
    if (waiting.length > 0 || stream === undefined || head === undefined)
      return { rows, waiting };
    const network = stream.connection.network;
    const key = `${network}:${head.chatKey}:${head.event.sequence}`;
    if (!placed.has(key))
      rows.push({ key, network, connection: stream.connection, match: head });
    placed.add(key);
    next[best] = (next[best] ?? 0) + 1;
  }
}
