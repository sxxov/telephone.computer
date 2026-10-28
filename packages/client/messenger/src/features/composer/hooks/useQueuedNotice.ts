import { QUEUED_NOTICE_AFTER_MS, QUEUED_NOTICE_MIN_MS } from "../../../limits";
import type { SendState } from "../send-state";
import { useHeldNotice } from "./useHeldNotice";

/**
 * Whether the notice for a send waiting for the network is up: a real wait
 * (not the moment a send is handed over) that has held, kept up for its minimum.
 */
export function useQueuedNotice(state: r<SendState>): boolean {
  return useHeldNotice(
    state.kind === "queued" && state.reason !== "waiting",
    QUEUED_NOTICE_AFTER_MS,
    QUEUED_NOTICE_MIN_MS,
  );
}
