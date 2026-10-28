import type { LocalConnection } from "@common/contracts/connector";
import type { ChatSummary } from "@common/contracts/native/read-model";
import type { CanonicalChatRef, SourceNetwork } from "@common/contracts/source";
import type { LinkedLocalAccount } from "../../connectors/runtime";

/** One connection's chats as loaded so far, in the native order. */
export interface ConnectionChats {
  readonly connection: r<LocalConnection>;
  readonly chats: readonly r<ChatSummary>[];
  /** More pages follow the loaded ones. */
  readonly more: boolean;
}

/** A chat in the mixed-network list (messenger.md U01). */
export interface ChatListRow {
  readonly chatKey: string;
  readonly summary: r<ChatSummary>;
  readonly chat: r<CanonicalChatRef>;
  readonly account: r<LinkedLocalAccount>;
  /** The account, shown when one network has chats from several accounts. */
  readonly accountLabel: string | null;
  /** Never set: the phone read this row (a `HeldChatRow` kept from the last run says `held: true`). */
  readonly held?: undefined;
}

export interface MergedChats {
  readonly rows: readonly r<ChatListRow>[];
  /** Indexes of the connections whose next page the list is waiting for. */
  readonly waiting: readonly number[];
}

/** Newest message time; chats without one sort last, as natively. */
function activity(summary: r<ChatSummary>): number {
  const time =
    summary.lastEvent === null
      ? Number.NaN
      : Date.parse(summary.lastEvent.sentAt);
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

function row(
  stream: r<ConnectionChats>,
  summary: r<ChatSummary>,
  label: boolean,
): r<ChatListRow> {
  return {
    chatKey: summary.chatKey,
    summary,
    chat: {
      network: summary.network,
      accountId: summary.accountId,
      conversationId: summary.conversationId,
    },
    account: { connection: stream.connection, accountId: summary.accountId },
    accountLabel: label ? summary.accountId : null,
  };
}

function severalAccounts(
  streams: readonly r<ConnectionChats>[],
): ReadonlySet<SourceNetwork> {
  const accounts = new Map<SourceNetwork, string>();
  const several = new Set<SourceNetwork>();
  for (const stream of streams)
    for (const summary of stream.chats) {
      const seen = accounts.get(summary.network);
      if (seen === undefined) accounts.set(summary.network, summary.accountId);
      else if (seen !== summary.accountId) several.add(summary.network);
    }
  return several;
}

/**
 * Merges each connection's chats, newest activity first, keeping every
 * connection's own order. A chat is placed only once no unloaded chat could
 * sort above it: the merge stops where a connection with more pages runs out,
 * and reports which connections to read next.
 */
export function mergeChats(
  streams: readonly r<ConnectionChats>[],
): MergedChats {
  const labelled = severalAccounts(streams);
  const next = streams.map(() => 0);
  const rows: r<ChatListRow>[] = [];
  // A page read again after a change can repeat a chat already placed.
  const placed = new Set<string>();
  for (;;) {
    const waiting: number[] = [];
    let best = -1;
    let bestTime = Number.NEGATIVE_INFINITY;
    streams.forEach((stream: r<ConnectionChats>, index: number) => {
      const head = stream.chats[next[index] ?? 0];
      if (head === undefined) {
        if (stream.more) waiting.push(index);
        return;
      }
      const time = activity(head);
      if (best < 0 || time > bestTime) [best, bestTime] = [index, time];
    });
    const stream = streams[best];
    const head = stream?.chats[next[best] ?? 0];
    if (waiting.length > 0 || stream === undefined || head === undefined)
      return { rows, waiting };
    const key = `${head.network}:${head.chatKey}`;
    if (!placed.has(key))
      rows.push(row(stream, head, labelled.has(head.network)));
    placed.add(key);
    next[best] = (next[best] ?? 0) + 1;
  }
}
