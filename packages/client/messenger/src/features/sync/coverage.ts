import type { LocalConnection } from "@common/contracts/connector";
import type {
  ChatCoverage,
  ReadImportCoverageResponse,
} from "@common/contracts/native/sync";
import { CHAT_COVERAGE_PAGE } from "../../limits";
import type { NativeBridge, ReadConnection } from "../../native/read-model";

/** One connection's import coverage, read through the generated bridge. */
export function readImportCoverage(
  bridge: Pick<NativeBridge, "readImportCoverage">,
  connection: r<LocalConnection>,
): Promise<ReadImportCoverageResponse> {
  return bridge.readImportCoverage({
    network: connection.network,
    connectionId: connection.connectionId,
    generation: connection.generation,
  });
}

/** The query key of one connection's coverage; a sync status hint invalidates it. */
export function importCoverageKey(connection: r<ReadConnection>) {
  return [
    "importCoverage",
    connection.network,
    connection.connectionId,
    connection.generation,
  ] as const;
}

/**
 * One connection's coverage of each chat that has a history import, by chat
 * key (the same key on the phone and the API, target §3). The bridge answers a
 * page of chats at a time, so this reads the pages one after another; a read
 * that is restarted stops between pages.
 */
export async function readChatCoverage(
  bridge: Pick<NativeBridge, "readChatCoverage">,
  connection: r<ReadConnection>,
  signal: AbortSignal,
): Promise<ReadonlyMap<string, ChatCoverage>> {
  const chats = new Map<string, ChatCoverage>();
  let cursor: string | undefined;
  do {
    signal.throwIfAborted();
    const page = await bridge.readChatCoverage({
      network: connection.network,
      connectionId: connection.connectionId,
      generation: connection.generation,
      ...(cursor === undefined ? {} : { cursor }),
      limit: CHAT_COVERAGE_PAGE,
    });
    for (const chat of page.chats) chats.set(chat.chatKey, chat);
    if (page.nextCursor !== null && page.nextCursor === cursor)
      throw new Error("The chat coverage cursor did not move on");
    cursor = page.nextCursor ?? undefined;
  } while (cursor !== undefined);
  return chats;
}

/** The query key of one connection's per-chat coverage; a sync status hint invalidates it. */
export function chatCoverageKey(connection: r<ReadConnection>) {
  return [
    "chatCoverage",
    connection.network,
    connection.connectionId,
    connection.generation,
  ] as const;
}
