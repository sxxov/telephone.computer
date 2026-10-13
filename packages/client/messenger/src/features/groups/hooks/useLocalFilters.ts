import type { CanonicalChatRef } from "@common/contracts/source";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LocalGroups } from "../../../data/groups";
import { useLocalStores } from "../../../db/stores";

/**
 * Local filters belong to this phone, not to an account, so they stay when
 * the person signs in or out.
 */
const LOCAL_OWNER = "device-local-profile-v1";

const localFilterKeys = {
  all: ["local-filters"] as const,
  list: ["local-filters", "list"] as const,
  members: (filterId: string) =>
    ["local-filters", "members", filterId] as const,
};

function useLocalGroups(): { groups: LocalGroups | null; failed: boolean } {
  const stores = useLocalStores();
  return { groups: stores.data?.groups ?? null, failed: stores.isError };
}

function opened(groups: LocalGroups | null): LocalGroups {
  if (groups === null) throw new Error("The local database is not open");
  return groups;
}

/** All Chats and this phone's filters. */
export function useLocalFilters() {
  const { groups, failed } = useLocalGroups();
  const query = useQuery({
    queryKey: localFilterKeys.list,
    queryFn: () => opened(groups).list(LOCAL_OWNER),
    enabled: groups !== null,
  });
  return {
    filters: query.data ?? null,
    failed: failed || query.isError,
  };
}

/** The canonical keys of the chats in one filter. */
export function useFilterMembers(filterId: string) {
  const { groups, failed } = useLocalGroups();
  const query = useQuery({
    queryKey: localFilterKeys.members(filterId),
    queryFn: () => opened(groups).memberKeys(LOCAL_OWNER, filterId),
    enabled: groups !== null,
  });
  return {
    keys: query.data as ReadonlySet<string> | undefined,
    failed: failed || query.isError,
  };
}

function useLocalMutation<In, Out>(
  run: (groups: LocalGroups, input: In) => Promise<Out>,
) {
  const { groups } = useLocalGroups();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: In) => run(opened(groups), input),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: localFilterKeys.all }),
  });
}

export function useCreateFilter() {
  return useLocalMutation((groups: LocalGroups, name: string) =>
    groups.create(LOCAL_OWNER, name),
  );
}

/** Deletes a filter; All Chats cannot be deleted (C46). */
export function useDeleteFilter() {
  return useLocalMutation((groups: LocalGroups, filterId: string) =>
    groups.delete(LOCAL_OWNER, filterId),
  );
}

export function useSetIncluded(filterId: string) {
  return useLocalMutation(
    (
      groups: LocalGroups,
      change: r<{ chat: CanonicalChatRef; included: boolean }>,
    ) =>
      groups.setIncluded(LOCAL_OWNER, filterId, change.chat, change.included),
  );
}
