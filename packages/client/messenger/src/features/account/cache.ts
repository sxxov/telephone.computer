import type { LocalConnection } from "@common/contracts/connector";
import type { SourceNetwork } from "@common/contracts/source";
import { readModelKeys, type NativeBridge } from "../../native/read-model";

/** What clearing the media cache freed across the connections, and the networks it could not clear. */
export type ClearedCache = {
  readonly freedBytes: number;
  readonly files: number;
  readonly failed: readonly SourceNetwork[];
};

/**
 * Empties each connection's media read cache (M10, U15), and the copy of an
 * attachment the system's viewers were last handed (NU-08). The connector
 * keeps what a send or an upload still needs; a connection that fails does
 * not stop the others.
 */
export async function clearMediaCaches(
  deps: r<{
    bridge: Pick<NativeBridge, "clearMediaCache">;
    /** Removes the copy of an attachment made for the system's viewer or share sheet (NU-08), which lives outside the connector's cache. */
    clearCopies: () => Promise<void>;
    report: (error: unknown) => void;
  }>,
  connections: readonly r<LocalConnection>[],
): Promise<ClearedCache> {
  let freedBytes = 0;
  let files = 0;
  const failed: SourceNetwork[] = [];
  for (const { network, connectionId, generation } of connections) {
    try {
      const cleared = await deps.bridge.clearMediaCache({
        network,
        connectionId,
        generation,
      });
      freedBytes += cleared.freedBytes;
      files += cleared.files;
    } catch (error) {
      deps.report(error);
      failed.push(network);
    }
  }
  // The copy is device content like the cache's files: a failure is reported, and does not stop the clear.
  await deps.clearCopies().then(undefined, deps.report);
  return { freedBytes, files, failed };
}

/** The parts of TanStack's QueryClient a media cache clear uses. */
export interface MediaCache {
  invalidateQueries(
    filters: r<{ queryKey: readonly unknown[] }>,
  ): Promise<void>;
}

/** The files on screen were removed: every media read on the connections reads again. */
export async function refreshMediaReads(
  cache: r<MediaCache>,
  connections: readonly r<LocalConnection>[],
): Promise<void> {
  await Promise.all(
    connections.map((connection: r<LocalConnection>) =>
      cache.invalidateQueries({ queryKey: readModelKeys.medias(connection) }),
    ),
  );
}

const MEGABYTE = 1024 * 1024;

/** A size a person reads: bytes up to a kilobyte, then kilobytes, then megabytes. */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} bytes`;
  if (bytes < MEGABYTE) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / MEGABYTE).toFixed(1)} MB`;
}

/** The answer to a clear, in words; "" before one ran. */
export function clearedText(cleared: r<ClearedCache> | undefined): string {
  if (cleared === undefined) return "";
  const parts = [
    cleared.files === 0
      ? "Nothing to clear. Photos and files load again when you open them."
      : `Cleared ${String(cleared.files)} files, ${sizeText(cleared.freedBytes)}. They load again when you open them.`,
  ];
  if (cleared.failed.length > 0)
    parts.push(`Could not clear ${cleared.failed.join(", ")}.`);
  return parts.join(" ");
}
