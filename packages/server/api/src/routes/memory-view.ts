import type {
  MemoryBrief,
  MemoryOwner,
  MemoryView,
} from "@common/contracts/http/memory-view";
import {
  placeKey,
  type createMemoryPlaceQueries,
  type Place,
  type PlaceOf,
} from "@server/common/control-db/queries/memory-places";
import type { FoundMemory } from "@server/common/memory/across";
import type { CitingMemory } from "@server/common/memory/by-sources";
import type { createLogger } from "@server/common/platform/logger";
import { onTenant, type TenantPool } from "../commit/tenant";

// How a memory read from a tenant is shown to the person who reads it (P3-20): whose it is, which of their
// chats it belongs to and which Space shares it. The tenants hold the memories; the control database knows the
// chats and Spaces, and is asked once for a page's worth.

/**
 * Named when a member has no profile name (M13). One stable name, so a person cannot be told apart from
 * another member by how a fallback is spelled.
 */
const MEMBER_NAME_FALLBACK = "A Space member";

export type MemoryPlaces = Pick<
  ReturnType<typeof createMemoryPlaceQueries>,
  "places" | "names"
>;
type Located = { tenantId: string; chatKey: string };

const NOWHERE: Place = { network: null, ownChatKey: null, space: null };

function ownerOf(
  reader: string,
  tenantId: string,
  names: ReadonlyMap<string, string>,
): MemoryOwner {
  return tenantId === reader
    ? { kind: "own" }
    : {
        kind: "member",
        tenantId,
        name: names.get(tenantId) ?? MEMBER_NAME_FALLBACK,
      };
}

/** The names the page's other members go by, read once for the page. */
function namesOf(
  places: MemoryPlaces,
  reader: string,
  memories: readonly r<Pick<PlaceOf, "tenantId">>[],
): Promise<Map<string, string>> {
  return places.names([
    ...new Set(
      memories
        .map((memory) => memory.tenantId)
        .filter((tenantId) => tenantId !== reader),
    ),
  ]);
}

function placesOf(
  places: MemoryPlaces,
  reader: string,
  memories: readonly r<Located>[],
): Promise<Map<string, Place>> {
  return places.places(
    reader,
    memories.map((memory) => ({
      tenantId: memory.tenantId,
      chatKey: memory.chatKey,
    })),
  );
}

/** The contract's view of each memory, in order, for `reader`. */
export async function memoryViews(
  places: MemoryPlaces,
  reader: string,
  memories: readonly r<FoundMemory>[],
): Promise<MemoryView[]> {
  const [found, names] = await Promise.all([
    placesOf(places, reader, memories),
    namesOf(places, reader, memories),
  ]);
  return memories.map((memory) => {
    const place = found.get(placeKey(memory)) ?? NOWHERE;
    return {
      id: memory.id,
      text: memory.text,
      sourceStartAt: memory.sourceStartAt,
      sourceEndAt: memory.sourceEndAt,
      status: memory.status,
      supersededBy: [...memory.supersededBy],
      replacedBy: memory.replacedBy === null ? null : { ...memory.replacedBy },
      reasons: [...memory.reasons],
      owner: ownerOf(reader, memory.tenantId, names),
      chat: { key: place.ownChatKey, network: place.network },
      space: place.space === null ? null : { ...place.space },
      citations: memory.citations.map((citation) => ({ ...citation })),
    };
  });
}

/** The popover's brief of each message's memories, in order, for `reader`. */
export async function memoryBriefs(
  places: MemoryPlaces,
  reader: string,
  perMessage: readonly (readonly r<CitingMemory>[])[],
): Promise<MemoryBrief[][]> {
  const [found, names] = await Promise.all([
    placesOf(places, reader, perMessage.flat()),
    namesOf(places, reader, perMessage.flat()),
  ]);
  return perMessage.map((memories) =>
    memories.map((memory) => {
      const place = found.get(placeKey(memory)) ?? NOWHERE;
      return {
        id: memory.id,
        text: memory.text,
        owner: ownerOf(reader, memory.tenantId, names),
        space: place.space === null ? null : { ...place.space },
      };
    }),
  );
}

/** One read of a tenant for a request: an unreachable tenant is `tenant_unavailable`. */
export function requestRead(
  tenants: Pick<TenantPool, "read">,
  logger: r<ReturnType<typeof createLogger>>,
  requestId: string,
) {
  return <T>(
    tenantId: string,
    signal: AbortSignal,
    work: Parameters<typeof tenants.read<T>>[2],
  ) =>
    onTenant(() => tenants.read(tenantId, signal, work), logger, {
      requestId,
      tenantId,
    });
}
