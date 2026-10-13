import { NATIVE_PAGE_MAX } from "@common/contracts/limits";
import type {
  ChatSummary,
  ListChatsResponse,
} from "@common/contracts/native/read-model";
import { CHANGE_READS_MAX } from "../limits";
import { enqueue, settle, type ReadModelCache } from "./cache";
import type { ChatPages } from "./queries";
import {
  readModelKeys,
  type NativeBridge,
  type ReadConnection,
} from "./read-model";

/*
 * A change names the chats it touched; a chat that is not named keeps its
 * place. So the cached list stays right from the first unnamed chat after
 * the first page (the anchor) on. A change re-reads the top of the list down
 * to the anchor and splices it onto the cached pages from the anchor on, less
 * the named chats the fresh top now holds. A named chat missing from the
 * fresh top was edited, removed, sent to or given late history, and may now
 * sit anywhere below the anchor: the cache is then cut back to the fresh top
 * and scrolling reads on from the anchor's page. Without an anchor within
 * CHANGE_READS_MAX reads, the fresh top replaces the cache. The list merge
 * drops a chat already shown, so a page read again after a cut cannot repeat
 * one.
 */

type Top = { chats: ChatSummary[]; next: string | null; anchored: boolean };

async function readTop(
  bridge: NativeBridge,
  connection: r<ReadConnection>,
  anchor: string | null,
): Promise<Top> {
  const chats: ChatSummary[] = [];
  let cursor: string | null = null;
  for (let reads = 0; reads < CHANGE_READS_MAX; reads++) {
    const page: ListChatsResponse = await bridge.listChats({
      network: connection.network,
      connectionId: connection.connectionId,
      generation: connection.generation,
      limit: NATIVE_PAGE_MAX,
      ...(cursor === null ? {} : { cursor }),
    });
    chats.push(...page.chats);
    cursor = page.nextCursor;
    const anchored = page.chats.some(
      (chat: r<ChatSummary>) => chat.chatKey === anchor,
    );
    // Without an anchor only the first page is cached: one read covers it.
    if (anchor === null || anchored || cursor === null)
      return { chats, next: cursor, anchored };
  }
  return { chats, next: cursor, anchored: false };
}

function anchorOf(
  old: r<ChatPages>,
  changed: ReadonlySet<string>,
): string | null {
  for (const page of old.pages.slice(1))
    for (const chat of page.chats)
      if (!changed.has(chat.chatKey)) return chat.chatKey;
  return null;
}

type Located = { page: number; row: number };

function locate(old: r<ChatPages>, chatKey: string): Located | null {
  for (const [page, cached] of old.pages.entries()) {
    const row = cached.chats.findIndex(
      (chat: r<ChatSummary>) => chat.chatKey === chatKey,
    );
    if (row >= 0) return { page, row };
  }
  return null;
}

/** The fresh top spliced onto the cached pages from the anchor on. */
function mergeChatHead(
  old: r<ChatPages>,
  top: r<Top>,
  anchorKey: string | null,
  changed: ReadonlySet<string>,
): r<ChatPages> {
  const at = top.chats.findIndex(
    (chat: r<ChatSummary>) => chat.chatKey === anchorKey,
  );
  const anchor = anchorKey === null ? null : locate(old, anchorKey);
  if (!top.anchored || at < 0 || anchor === null || anchor.page === 0)
    return {
      pages: [{ chats: top.chats, nextCursor: top.next }],
      pageParams: [null],
    };
  const head = top.chats.slice(0, at);
  const fresh = new Set(head.map((chat: r<ChatSummary>) => chat.chatKey));
  // A named chat outside the fresh top may now sit anywhere below the anchor.
  const settled = [...changed].every((chatKey: string) => fresh.has(chatKey));
  const cut = settled ? old.pages.length : anchor.page;
  const start = old.pageParams[anchor.page] ?? null;
  const pages: r<ListChatsResponse>[] = [{ chats: head, nextCursor: start }];
  const pageParams: (string | null)[] = [null];
  for (let index = anchor.page; index < cut; index++) {
    const page = old.pages[index];
    if (page === undefined) break;
    const rows =
      index === anchor.page ? page.chats.slice(anchor.row) : page.chats;
    pages.push({
      ...page,
      chats: rows.filter((chat: r<ChatSummary>) => !fresh.has(chat.chatKey)),
    });
    pageParams.push(old.pageParams[index] ?? null);
  }
  return { pages, pageParams };
}

/** Brings a cached chat list up to date after a change names `chatKeys`. */
export function refreshChatList(
  cache: ReadModelCache,
  bridge: NativeBridge,
  connection: r<ReadConnection>,
  chatKeys: readonly string[],
): Promise<void> {
  const queryKey = readModelKeys.chats(connection);
  return enqueue(
    cache,
    JSON.stringify(queryKey),
    "head",
    chatKeys,
    async (changed: ReadonlySet<string>) => {
      try {
        const data = cache.getQueryData(queryKey) as r<ChatPages> | undefined;
        if (data === undefined) return;
        const anchor = anchorOf(data, changed);
        const top = await readTop(bridge, connection, anchor);
        await settle(cache, queryKey);
        cache.setQueryData(queryKey, (old: unknown) =>
          old === undefined
            ? old
            : mergeChatHead(old as r<ChatPages>, top, anchor, changed),
        );
      } catch (error) {
        // The cache stays as it was, marked for a full read when a screen
        // next opens it; the failure itself is reported.
        await cache.invalidateQueries({
          queryKey,
          exact: true,
          refetchType: "none",
        });
        throw new Error("Native chat list refresh failed", { cause: error });
      }
    },
  );
}
