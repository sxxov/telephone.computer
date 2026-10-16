import type { LocalConnection } from "@common/contracts/connector";
import type { NativeBridge } from "../../native/read-model";

/** What the media read caches hold across the connections, and the networks that could not say. */
export type CacheSize = {
  readonly bytes: number;
  readonly files: number;
  readonly failed: readonly LocalConnection["network"][];
};

/**
 * Asks each connection how much its media read cache holds (M13), as the
 * clear that follows would free it. A connection that fails does not stop the
 * others, and is named so the size is not claimed whole.
 */
export async function readCacheSize(
  deps: r<{
    bridge: Pick<NativeBridge, "readMediaCacheSize">;
    report: (error: unknown) => void;
  }>,
  connections: readonly r<LocalConnection>[],
): Promise<CacheSize> {
  let bytes = 0;
  let files = 0;
  const failed: LocalConnection["network"][] = [];
  for (const { network, connectionId, generation } of connections) {
    try {
      const size = await deps.bridge.readMediaCacheSize({
        network,
        connectionId,
        generation,
      });
      bytes += size.bytes;
      files += size.files;
    } catch (error) {
      deps.report(error);
      failed.push(network);
    }
  }
  return { bytes, files, failed };
}

/** How many chats the sources muted across the connections, and the networks that could not say. */
export type MutedCount = {
  readonly muted: number;
  readonly failed: readonly LocalConnection["network"][];
};

/** Asks each connection how many of its chats the source muted (M13); a connection that fails is named. */
export async function countMutedChats(
  deps: r<{
    bridge: Pick<NativeBridge, "countMutedChats">;
    report: (error: unknown) => void;
  }>,
  connections: readonly r<LocalConnection>[],
): Promise<MutedCount> {
  let muted = 0;
  const failed: LocalConnection["network"][] = [];
  for (const { network, connectionId, generation } of connections) {
    try {
      muted += (
        await deps.bridge.countMutedChats({ network, connectionId, generation })
      ).muted;
    } catch (error) {
      deps.report(error);
      failed.push(network);
    }
  }
  return { muted, failed };
}

/** The count a row shows: "2", or "2+" when a connection could not be asked. */
export function mutedText(count: r<MutedCount>): string {
  return `${String(count.muted)}${count.failed.length > 0 ? "+" : ""}`;
}
