import type { LocalConnection } from "@common/contracts/connector";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { useReadModel } from "../../native/context";
import { profilesQuery } from "../../native/queries";
import { unopenedConnection } from "../../native/read-model";
import { profilesBySender, senderLabel } from "../conversation/senders";
import { memoryKeys } from "./queries";
import type { MemoryItem } from "./requests";
import type { ChatMemories } from "./search-queries";
import { sourceLookupQuery, type SourceLookup } from "./sources";

/** The part of TanStack's QueryClient that reads cached memory lists. */
export interface MemoryLists {
  getQueriesData<T>(
    filters: r<{ queryKey: readonly unknown[] }>,
  ): readonly (readonly [readonly unknown[], T | undefined])[];
}

/**
 * A memory of one chat that Search already read, found by its id in the
 * cached lists and searches of that chat. The memory comes from what the app
 * read, never from the route.
 */
export function findCachedMemory(
  cache: MemoryLists,
  userId: string,
  chatKey: string,
  memoryId: string,
): MemoryItem | null {
  const cached = cache.getQueriesData<ChatMemories>({
    queryKey: memoryKeys.all(userId),
  });
  for (const [key, items] of cached) {
    if (key[2] !== "recent" && key[2] !== "search") continue;
    if (key[3] !== chatKey) continue;
    const found = items?.find((item: r<MemoryItem>) => item.id === memoryId);
    if (found !== undefined) return found;
  }
  return null;
}

export type SourceMessages = {
  /** The read of the chat has not ended yet. */
  readonly pending: boolean;
  readonly failed: boolean;
  readonly lookup: SourceLookup | null;
  /** How each found sender is named, by sender id. */
  readonly names: ReadonlyMap<string, string>;
};

/**
 * The messages a memory cites, found in the chat on this phone, with their
 * senders' names. Without a connection to read, or without anything to find,
 * nothing is read.
 */
export function useSourceMessages(
  connection: r<LocalConnection> | null,
  chatKey: string,
  memoryId: string,
  sourceMessageIds: readonly string[],
): SourceMessages {
  const readModel = useReadModel();
  const open = connection ?? unopenedConnection("whatsapp");
  const reading = connection !== null && sourceMessageIds.length > 0;
  const lookup = useQuery({
    ...sourceLookupQuery(readModel, open, chatKey, memoryId, sourceMessageIds),
    enabled: reading,
  });
  const senders = useMemo(
    () =>
      [
        ...new Set(
          [...(lookup.data?.found.values() ?? [])].map(
            (message: r<{ senderId: string }>) => message.senderId,
          ),
        ),
      ].sort(),
    [lookup.data],
  );
  const profiles = useQuery({
    ...profilesQuery(readModel, open, senders),
    enabled: connection !== null && senders.length > 0,
  });
  const names = useMemo(() => {
    const byId = profilesBySender(profiles.data ?? []);
    return new Map(
      senders.map((id: string) => [id, senderLabel(id, byId.get(id)).text]),
    );
  }, [senders, profiles.data]);
  return {
    pending: reading && lookup.isPending,
    failed: lookup.isError,
    lookup: lookup.data ?? null,
    names,
  };
}
