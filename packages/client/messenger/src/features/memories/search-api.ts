import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import {
  usePaidGroups,
  type PaidAccount,
  type ReadyAccount,
} from "../groups/api";
import type { GroupItem } from "../groups/requests";
import type { Selection } from "../groups/selection";
import {
  mergeMemoryResults,
  ownMemoryResults,
  type MemoryChat,
  type MemoryResult,
} from "./results";
import {
  chatMemoriesQuery,
  spaceChatsQuery,
  type ChatMemories,
} from "./search-queries";
import { spaceNameOf, type SpaceChats } from "./spaces";

/** The parts of a query result the combined reads keep. */
type Read = {
  data: ChatMemories | undefined;
  isError: boolean;
  isPending: boolean;
  refetch(): Promise<unknown>;
};

type Reads = {
  readonly lists: readonly (ChatMemories | undefined)[];
  readonly pending: boolean;
  readonly failed: boolean;
  retry(): void;
};

// Combined by TanStack, which keeps the result while the reads are the same.
function combineReads(results: readonly r<Read>[]): Reads {
  const broken = results.filter(
    (read: r<Read>) => read.isError || read.data === null,
  );
  return {
    lists: results.map((read: r<Read>) => read.data),
    pending: results.some((read: r<Read>) => read.isPending),
    failed: broken.length > 0,
    retry: () => {
      for (const read of broken) void read.refetch();
    },
  };
}

export type MemoryResults = {
  readonly results: readonly MemoryResult[];
  /** Some chat's memories are still being read. */
  readonly pending: boolean;
  /** Some chat's memories could not be read; the rest are shown. */
  readonly failed: boolean;
  retry(): void;
};

/** Looks up the name of the Space a chat is in; null for a chat in none. */
export type SpaceNames = (chatKey: string) => string | null;

// Combined by TanStack, which keeps the result while the reads are the same.
function combineSelections(
  results: readonly { data: Selection | null | undefined }[],
): readonly (Selection | null)[] {
  return results.map(
    (result: r<{ data: Selection | null | undefined }>) => result.data ?? null,
  );
}

function useSelections(
  account: ReadyAccount | null,
  groups: readonly r<GroupItem>[],
): readonly (r<Selection> | null)[] {
  return useQueries({
    queries:
      account === null
        ? []
        : groups.map((group: r<GroupItem>) =>
            spaceChatsQuery(account.api.client, account.userId, group.groupId),
          ),
    combine: combineSelections,
  });
}

/**
 * Which Space each chat is in, for the Space name on a memory: the active
 * Spaces' chat selections, read once and kept with the group's own data.
 * Without a signed-in account there are no Spaces.
 */
export function useChatSpaces(paid: PaidAccount): SpaceNames {
  const groups = usePaidGroups(paid);
  const active = useMemo(
    () =>
      groups.items.filter((group: r<GroupItem>) => group.status === "active"),
    [groups.items],
  );
  const selections = useSelections(
    paid.kind === "ready" ? paid.account : null,
    active,
  );
  return useMemo(() => {
    const spaces: SpaceChats[] = active.map(
      (group: r<GroupItem>, index: number) => ({
        name: group.name,
        selection: selections[index] ?? null,
      }),
    );
    return (chatKey: string) => spaceNameOf(chatKey, spaces);
  }, [active, selections]);
}

/**
 * The person's own memories of the given chats: their newest while `text` is
 * empty, else those matching it. One read per chat (the memory API is chat by
 * chat), and a chat whose read failed does not hide the others. Reads wait
 * until `enabled`; without a signed-in account there is nothing to read.
 */
export function useMemoryResults(
  paid: PaidAccount,
  chats: readonly r<MemoryChat>[],
  text: string,
  enabled: boolean,
  spaceName: SpaceNames,
): MemoryResults {
  const account = paid.kind === "ready" ? paid.account : null;
  const reads = useQueries({
    queries:
      account === null
        ? []
        : chats.map((chat: r<MemoryChat>) => ({
            ...chatMemoriesQuery(
              account.api.client,
              account.userId,
              chat.chatKey,
              text,
            ),
            enabled,
          })),
    combine: combineReads,
  });
  const results = useMemo(
    () =>
      mergeMemoryResults(
        chats.map((chat: r<MemoryChat>, index: number) => {
          const list = reads.lists[index];
          return list === undefined || list === null
            ? []
            : ownMemoryResults(list, chat, spaceName(chat.chatKey));
        }),
        text,
      ),
    [chats, reads.lists, text, spaceName],
  );
  return {
    results,
    pending: enabled && reads.pending,
    failed: reads.failed,
    retry: reads.retry,
  };
}
