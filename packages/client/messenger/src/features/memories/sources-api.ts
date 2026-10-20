import type { LocalConnection } from "@common/contracts/connector";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { ReadyAccount } from "../groups/api";
import { senderLabel } from "../../lib/names";
import { useReadModel } from "../../native/context";
import { profilesQuery } from "../../native/queries";
import { unopenedConnection } from "../../native/read-model";
import { profilesBySender } from "../conversation/senders";
import { memoryByIdQuery } from "./queries";
import { sourceLookupQuery, type SourceLookup } from "./sources";

/**
 * One memory with its citations, read by id for the Sources sheet (P3-20): the person's own, or another
 * member's when `owner` names them. The server authorizes it like the reads that found it.
 */
export function useMemoryById(
  account: ReadyAccount,
  memoryId: string,
  owner: string | null,
) {
  return useQuery(
    memoryByIdQuery(account.api.client, account.userId, memoryId, owner),
  );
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
