import { useEffect, useRef } from "react";
import { lateGroup, type GroupMemory } from "../late-group";
import type { ItemEnv } from "./MessageItem";

/**
 * Arms the list's anchor when a message's inline group arrives after its row was drawn (C146): a group the phone knew when the row was
 * drawn is in its first frame, and one that arrives later is growth at the list's end that the glide takes, as a send's is, so the list
 * rises to its new end on one spring instead of jumping there.
 */
export function useLateGroup(
  env: r<Pick<ItemEnv, "onLateGroup">>,
  messageId: string,
  grouped: boolean,
): void {
  const seen = useRef<GroupMemory | null>(null);
  const arrival = lateGroup(seen.current, messageId, grouped);
  seen.current = arrival.memory;
  const arrived = arrival.late;
  useEffect(() => {
    if (arrived) env.onLateGroup();
  }, [arrived]);
}
