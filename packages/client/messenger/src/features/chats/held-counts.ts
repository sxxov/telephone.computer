import { useEffect, useMemo } from "react";
import { lastKnown } from "../last-known";
import { withHeldCounts, type ChatTab } from "./tabs";

const heldCount = (key: string): number | null =>
  lastKnown.tally(`chats.unread.${key}`)?.count ?? null;

/**
 * The pill counts, held from the last run until the chat list's first read answers, and kept when it has: All's count
 * and each Space's draw in the first frame and change in place, so the bar's pills never grow when a count lands.
 */
export function useHeldTabs(
  tabs: readonly r<ChatTab>[],
  rowsRead: boolean,
): readonly ChatTab[] {
  useEffect(() => {
    if (!rowsRead) return;
    for (const tab of tabs)
      if (typeof tab.count === "number")
        lastKnown.setTally(`chats.unread.${tab.key}`, {
          count: tab.count,
          more: false,
        });
  }, [tabs, rowsRead]);
  return useMemo(
    () => withHeldCounts(tabs, heldCount, rowsRead),
    [tabs, rowsRead],
  );
}
