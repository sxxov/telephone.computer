import { OpaqueId } from "@common/contracts/source";
import { useMemo, useRef, useState } from "react";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { chatTitle, reading } from "../../lib";
import { useChatSummary } from "../chats/api";
import { useLinkedAccounts } from "../connections/api";
import type { PaidAccount, ReadyAccount } from "../groups/api";
import { useSearchedChat } from "../search/api";
import type { FoundMemory } from "./found";
import { chatOfFound, memoryResultOf, type MemoryResult } from "./results";
import { heldMemoryFor, memoryToShow } from "./sources-seed";
import { sourceEntries } from "./sources";
import { useMemoryById, useSourceMessages } from "./sources-api";

export type RouteParams = {
  memoryId?: string | string[];
  owner?: string | string[];
};

/**
 * What a Sources route names: a memory, and when it is another member's the
 * member who owns it, as the search result said (the server reads it from
 * their database when it is authorized like the search that found it).
 */
export type Route = {
  readonly memoryId: string;
  readonly owner: string | null;
};

export function routeOf(params: r<RouteParams>): Route | null {
  return OpaqueId.allows(params.memoryId)
    ? {
        memoryId: params.memoryId,
        owner: OpaqueId.allows(params.owner) ? params.owner : null,
      }
    : null;
}

export type SourcesProps = {
  paid: Extract<PaidAccount, { kind: "ready" }>;
  account: ReadyAccount;
  route: Route;
};

/** The sheet's memory as it was first read: deleting it reads it again, as invalidated, and the sheet stays as it was. */
function useFirstRead(found: FoundMemory | null): FoundMemory | null {
  const first = useRef<FoundMemory | null>(null);
  if (first.current === null && found !== null) first.current = found;
  return first.current;
}

/**
 * The memory as a result, with its chat named as the phone names it when the
 * phone lists the chat, else as the network does; and the connection that
 * holds the chat, which the cited messages are looked for through.
 */
function useSourcesChat(
  found: FoundMemory | null,
  seed: r<MemoryResult> | null,
) {
  const linked = useLinkedAccounts();
  const network = found?.chat.network ?? seed?.chat.network ?? null;
  const connection =
    linked.accounts.find(
      (candidate: r<LinkedLocalAccount>) =>
        candidate.connection.network === network,
    )?.connection ?? null;
  const chatKey = found?.chat.key ?? seed?.chat.chatKey ?? "";
  const listed = useChatSummary(connection, chatKey).summary;
  const searched = useSearchedChat(connection, chatKey);
  const title = listed === null ? (searched?.title ?? null) : chatTitle(listed);
  const memory: MemoryResult | null = useMemo(() => {
    if (found === null) return null;
    const { key } = found.chat;
    const names = new Map(
      title === null || key === null
        ? []
        : [[key, { chatKey: key, network: found.chat.network, title }]],
    );
    return memoryResultOf(found, chatOfFound(found, names));
  }, [found, title]);
  return { connection, chatKey, memory };
}

/** The memory the sheet shows, and its cited messages as this phone found them. */
export function useSourcesModel(props: r<SourcesProps>) {
  const { account, route } = props;
  const read = useMemoryById(account, route.memoryId, route.owner);
  const found = useFirstRead(
    read.data?.kind === "memory" ? read.data.memory : null,
  );
  // What Search held of the memory draws until the read answers.
  const [seed] = useState(() => heldMemoryFor(route.memoryId));
  const sought = useSourcesChat(found, seed);
  const { connection, chatKey } = sought;
  const memory = memoryToShow(read.data !== undefined, sought.memory, seed);
  // Only the person's own memory's messages are on this phone to look for.
  const ids = useMemo(
    () =>
      memory === null || memory.owner.kind !== "own"
        ? []
        : memory.citations.map(
            (citation: r<{ sourceMessageId: string }>) =>
              citation.sourceMessageId,
          ),
    [memory],
  );
  const messages = useSourceMessages(connection, chatKey, route.memoryId, ids);
  const entries = useMemo(
    () =>
      memory === null
        ? []
        : sourceEntries(memory.citations, memory.owner, messages),
    [memory, messages],
  );
  return { memory, entries, read: read.data ?? null, failed: read.isError };
}

/** What the sheet says while it has no memory to show, and whether it is still reading. */
export function missingText(model: r<ReturnType<typeof useSourcesModel>>): {
  text: string;
  waiting: boolean;
} {
  if (model.failed || model.read?.kind === "unavailable")
    return {
      text: "Couldn't read this memory just now. Close this and try again.",
      waiting: false,
    };
  if (model.read === null)
    return { text: reading("this memory"), waiting: true };
  return {
    text: "This memory is no longer available. Close this and search again.",
    waiting: false,
  };
}
