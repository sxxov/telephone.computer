import type { InviteMember } from "@common/contracts/http/groups";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import * as Crypto from "expo-crypto";
import { useEffect, useMemo } from "react";
import { Platform } from "react-native";
import type { AppApi } from "../../api/app";
import { useApi } from "../../api/context";
import { deviceModel } from "../../data/device-model";
import {
  forgetInstallationId,
  getInstallationId,
} from "../../data/installation";
import { localDatabase } from "../../db/local";
import { useAccount } from "../account/api";
import { selectionHints } from "../sync/resume";
import { PendingGroupCreation } from "./creation";
import { inviteToken } from "./invite-link";
import type { CreatedProgress } from "./draft";
import { readMembers } from "./members";
import {
  groupKeys,
  groupsQuery,
  membersQuery,
  selectionQuery,
} from "./queries";
import { changeRegisteredSelection, type ChatIdentity } from "./registration";
import {
  deleteGroup,
  inviteMember,
  joinGroup,
  leaveGroup,
  removeMember,
  revokeInvitation,
  setMemberRole,
  type GroupItem,
  type GroupsPage,
} from "./requests";
import { readSelection, type SelectionChange } from "./selection";
import {
  createSpace,
  liveCreationSteps,
  type SpaceRequest,
} from "./space-creation";
import { isUsableGroup } from "./view";

type MembershipChange = Awaited<ReturnType<typeof leaveGroup>>;
type Deletion = Awaited<ReturnType<typeof deleteGroup>>;

/** A signed-in account: paid groups belong to it. */
export type ReadyAccount = { readonly api: AppApi; readonly userId: string };

export type PaidAccount =
  | { readonly kind: "ready"; readonly account: ReadyAccount }
  | {
      readonly kind:
        | "unconfigured"
        | "checking"
        | "signed_out"
        | "upgrade_required"
        | "failed";
    };

/** The account paid groups are read for, or why there is none. */
export function usePaidAccount(): PaidAccount {
  const api = useApi();
  const account = useAccount();
  if (api === null) return { kind: "unconfigured" };
  if (account.isError) return { kind: "failed" };
  const data = account.data;
  if (data === undefined) return { kind: "checking" };
  return data.kind === "signed_in"
    ? { kind: "ready", account: { api, userId: data.userId } }
    : { kind: data.kind };
}

/** The paid groups of a signed-in account; more pages load on request. */
export function usePaidGroups(paid: PaidAccount) {
  const account = paid.kind === "ready" ? paid.account : null;
  const query = useInfiniteQuery({
    ...groupsQuery(account?.api.client ?? null, account?.userId ?? ""),
    enabled: account !== null,
  });
  const items = useMemo(
    () => query.data?.pages.flatMap((page: r<GroupsPage>) => page.items) ?? [],
    [query.data],
  );
  return {
    items: items as readonly GroupItem[],
    pending: account !== null && query.isPending,
    failed: query.isError,
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
    retry: () => void query.refetch(),
  };
}

/**
 * The paid groups on the Chats carousel (Spaces in the UI): the account's
 * usable ones, every page of the list read as the pages arrive. `settled` once
 * the list is known to be complete, or the account cannot have groups (signed
 * out, unsupported build or app); an account still being checked, or a failed
 * read, is not settled, so a chosen group is kept while the list is unknown.
 */
export function useUsableGroups(paid: PaidAccount) {
  const groups = usePaidGroups(paid);
  const { hasMore, loadingMore, failed, loadMore } = groups;
  useEffect(() => {
    if (hasMore && !loadingMore && !failed) loadMore();
  }, [hasMore, loadingMore, failed]);
  const items = useMemo(
    () => groups.items.filter(isUsableGroup),
    [groups.items],
  );
  const noGroups =
    paid.kind === "signed_out" ||
    paid.kind === "unconfigured" ||
    paid.kind === "upgrade_required";
  return {
    items,
    settled:
      noGroups ||
      (paid.kind === "ready" && !groups.pending && !failed && !hasMore),
  };
}

/** One paid group, reading further pages of the list until it is found. */
export function usePaidGroup(account: ReadyAccount, groupId: string) {
  const groups = usePaidGroups({ kind: "ready", account });
  const group = groups.items.find(
    (item: r<GroupItem>) => item.groupId === groupId,
  );
  const missing = group === undefined && !groups.pending;
  const { hasMore, loadingMore, failed, loadMore } = groups;
  useEffect(() => {
    if (missing && hasMore && !loadingMore && !failed) loadMore();
  }, [missing, hasMore, loadingMore, failed]);
  return {
    group: group ?? null,
    settled: group !== undefined || failed || (missing && !hasMore),
    failed,
    retry: groups.retry,
  };
}

/**
 * A paid group's whole selection. Pages are read one after another as each
 * arrives; a change while paging starts the read again from the first page.
 */
export function useSelection(
  account: ReadyAccount | null,
  groupId: string | null,
) {
  const queryClient = useQueryClient();
  const options = selectionQuery(
    account?.api.client ?? null,
    account?.userId ?? "",
    groupId ?? "",
  );
  // Without an account and a group the read stays idle: the chat list keeps
  // one component across tabs, so the hook cannot be skipped for All Chats.
  const query = useInfiniteQuery({
    ...options,
    enabled: account !== null && groupId !== null,
  });
  // One read per change of the pages, so a group with many chats is not
  // folded again on every render.
  const read = useMemo(() => readSelection(query.data?.pages), [query.data]);
  const { hasNextPage, isFetching, isError, fetchNextPage } = query;
  useEffect(() => {
    if (isError || isFetching) return;
    if (read.kind === "changed")
      void queryClient.resetQueries({ queryKey: options.queryKey });
    else if (hasNextPage) void fetchNextPage();
  }, [query.data, read.kind, isError, isFetching, hasNextPage]);
  return {
    read,
    failed: isError,
    retry: () => void query.refetch(),
  };
}

/** A call for a signed-in account; the account's cached group reads are read again once it settles. */
export function useAccountMutation<In, Out>(
  account: ReadyAccount,
  run: (input: In) => Promise<Out>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: groupKeys.account(account.userId),
      }),
  });
}

/** A selection change and the loaded chats the server must know first. */
export type RegisteredChange = {
  readonly change: SelectionChange;
  readonly chats: readonly ChatIdentity[];
};

/**
 * Registers the chats a change names, then changes the selection; the
 * group's cached reads are then read again, and the sync services hear that
 * the change settled.
 */
export function useChangeSelection(account: ReadyAccount, groupId: string) {
  return useAccountMutation(account, (input: r<RegisteredChange>) =>
    changeRegisteredSelection(
      account.api.client,
      groupId,
      input.change,
      input.chats,
      {
        read: getInstallationId,
        forget: forgetInstallationId,
        model: deviceModel(Platform),
      },
      selectionHints.emit,
    ),
  );
}

/**
 * A paid group's members, a page at a time. A membership change while paging
 * starts the list again from the newest member.
 */
export function useMembers(account: ReadyAccount, groupId: string) {
  const queryClient = useQueryClient();
  const options = membersQuery(account.api.client, account.userId, groupId);
  const query = useInfiniteQuery(options);
  const read = readMembers(query.data?.pages);
  const { isFetching } = query;
  useEffect(() => {
    if (read.kind === "changed" && !isFetching)
      void queryClient.resetQueries({ queryKey: options.queryKey });
  }, [read.kind, isFetching]);
  return {
    read,
    failed: query.isError,
    hasMore: query.hasNextPage,
    loadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
    retry: () => void query.refetch(),
  };
}

export function useRemoveMember(account: ReadyAccount, groupId: string) {
  return useAccountMutation(account, (memberTenantId: string) =>
    removeMember(account.api.client, groupId, memberTenantId),
  );
}

export function useSetMemberRole(account: ReadyAccount, groupId: string) {
  return useAccountMutation(
    account,
    (change: r<{ memberTenantId: string; role: "admin" | "member" }>) =>
      setMemberRole(account.api.client, groupId, change),
  );
}

async function creationStore(): Promise<PendingGroupCreation> {
  return new PendingGroupCreation(await localDatabase(), Crypto.randomUUID);
}

const pendingKey = (account: ReadyAccount) =>
  [...groupKeys.account(account.userId), "pending-creation"] as const;

/**
 * A paid group creation this phone has not seen confirmed. Without an
 * account there is none to read.
 */
export function usePendingCreation(account: ReadyAccount | null) {
  return useQuery({
    queryKey:
      account === null
        ? [...groupKeys.all, "pending-creation", "signed-out"]
        : pendingKey(account),
    enabled: account !== null,
    queryFn: async () =>
      account === null
        ? null
        : (await creationStore()).read({
            origin: account.api.origin,
            ownerId: account.userId,
          }),
  });
}

/** One try at creating a Space, and where the draft learns how far it got. */
export type CreateSpaceInput = {
  readonly request: SpaceRequest;
  readonly onProgress: (progress: r<CreatedProgress>) => void;
};

/**
 * Creates a Space: a new paid group (a pending creation is confirmed, not
 * repeated), then the chosen chats and the invitations. Without a signed-in
 * account the try fails at once.
 */
export function useCreateSpace(paid: PaidAccount) {
  const queryClient = useQueryClient();
  const account = paid.kind === "ready" ? paid.account : null;
  return useMutation({
    mutationFn: async (input: r<CreateSpaceInput>) => {
      if (account === null)
        throw new Error("Creating a Space needs a signed-in account");
      const steps = liveCreationSteps({
        client: account.api.client,
        store: await creationStore(),
        scope: { origin: account.api.origin, ownerId: account.userId },
        installation: { read: getInstallationId, forget: forgetInstallationId },
        settled: selectionHints.emit,
      });
      return createSpace(steps, input.request, input.onProgress);
    },
    onSettled: () =>
      account === null
        ? undefined
        : queryClient.invalidateQueries({
            queryKey: groupKeys.account(account.userId),
          }),
  });
}

/** Joins with an invitation code or a Space invite link, as pasted: the token is taken from it. */
export function useJoinGroup(account: ReadyAccount) {
  return useAccountMutation(account, (pasted: string) =>
    joinGroup(account.api.client, inviteToken(pasted)),
  );
}

export function useInvite(account: ReadyAccount, groupId: string) {
  return useAccountMutation(account, (input: r<InviteMember>) =>
    inviteMember(account.api.client, groupId, input),
  );
}

export function useRevokeInvite(account: ReadyAccount, groupId: string) {
  return useAccountMutation(account, (invitationId: string) =>
    revokeInvitation(account.api.client, groupId, invitationId),
  );
}

export function useDeleteGroup(account: ReadyAccount, groupId: string) {
  return useAccountMutation<void, Deletion>(account, () =>
    deleteGroup(account.api.client, groupId),
  );
}

export function useLeaveGroup(account: ReadyAccount, groupId: string) {
  return useAccountMutation<void, MembershipChange>(account, () =>
    leaveGroup(account.api.client, groupId),
  );
}
