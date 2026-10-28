import type { ReadModelCache } from "../../native/cache";
import { readModelKeys, type ReadConnection } from "../../native/read-model";

/**
 * Whether a chat's first page of messages is in the cache: read, not being read. A chat opened again has it, and its
 * conversation is drawn on the push's first frame with no skeleton (OWN-6, the art director's option C).
 */
export function timelineInHand(
  cache: r<Pick<ReadModelCache, "getQueryData">>,
  target: r<{ connection: ReadConnection; chatKey: string }>,
): boolean {
  return (
    cache.getQueryData(
      readModelKeys.timeline(target.connection, target.chatKey),
    ) !== undefined
  );
}
