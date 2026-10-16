import { useEffect } from "react";
import { useChatList } from "../../chats/api";
import { useLinkedAccounts } from "../../connections/api";

/**
 * Every chat on this phone, for a list sorted by name: pages are read one
 * after another until none is left (a failed read stops, and is reported).
 */
export function useEveryChat() {
  const linked = useLinkedAccounts();
  const chats = useChatList(linked.accounts);
  const { hasMore, loadingMore, failed } = chats;
  useEffect(() => {
    if (hasMore && !loadingMore && failed.length === 0) chats.loadMore();
  }, [hasMore, loadingMore, failed.length, chats.rows.length]);
  const reading =
    failed.length > 0
      ? "failed"
      : chats.pending || hasMore || loadingMore
        ? "reading"
        : "done";
  return { chats, reading } as const;
}
