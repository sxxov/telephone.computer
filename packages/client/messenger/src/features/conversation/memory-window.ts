import type { TimelineEvent } from "@common/contracts/native/read-model";
import { useCallback, useMemo, useState } from "react";
import { MEMORY_WINDOW_SEQUENCES } from "../../limits";
import {
  memoryWindowIds,
  openingRange,
  type VisibleRange,
} from "./memory-marks";

/**
 * The messages whose memories to read, from what the timeline reports on
 * screen. `onVisible` is called with the newest and oldest sequences on
 * screen; the ids only change when the range crosses a block (see
 * `memoryWindowIds`), so scrolling inside one asks for nothing new.
 */
export function useMemoryWindow(events: readonly r<TimelineEvent>[]): {
  messageIds: readonly string[];
  onVisible: (newest: string, oldest: string) => void;
} {
  const [range, setRange] = useState<VisibleRange | null>(null);
  // Until the list says what is on screen it is at its newest message (OWN-6).
  const messageIds = useMemo(
    () =>
      memoryWindowIds(
        events,
        range ?? openingRange(events),
        MEMORY_WINDOW_SEQUENCES,
      ),
    [events, range],
  );
  const onVisible = useCallback((newest: string, oldest: string) => {
    setRange((before: r<VisibleRange> | null) =>
      before?.newest === newest && before.oldest === oldest
        ? before
        : { newest, oldest },
    );
  }, []);
  return { messageIds, onVisible };
}
