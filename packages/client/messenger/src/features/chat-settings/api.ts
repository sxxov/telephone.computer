import type { SourceNetwork } from "@common/contracts/source";
import * as Sentry from "@sentry/react-native";
import { useMutation, useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Linking } from "react-native";
import { appPlatform } from "../../native/app";
import {
  usePaidGroups,
  type PaidAccount,
  type ReadyAccount,
} from "../groups/api";
import type { GroupItem } from "../groups/requests";
import type { Selection } from "../groups/selection";
import { spaceChatsQuery } from "../memories/search-queries";
import { chatMemoryCountQuery, type MemoryCount } from "./memory-count";
import { isNoHandler, openSourceApp, type SourceOpeners } from "./open-app";
import { chatSpaceOf, type ChatSpace, type SpaceReads } from "./space";

/** How many memories the chat has, read once and read again whenever memories change. */
export function useChatMemoryCount(
  account: ReadyAccount,
  chatKey: string,
): MemoryCount {
  const query = useQuery(
    chatMemoryCountQuery(account.api.client, account.userId, chatKey),
  );
  if (query.isPending) return { kind: "loading" };
  if (query.isError || query.data === null) return { kind: "failed" };
  return { kind: "ready", ...query.data };
}

/** The parts of a chat selection read that the Space lookup needs. */
type SelectionRead = {
  data: r<Selection> | null | undefined;
  isPending: boolean;
};

// Combined by TanStack, which keeps the result while the reads are the same.
function combineSpaceReads(results: readonly r<SelectionRead>[]): SpaceReads {
  return {
    selections: results.map((read: r<SelectionRead>) => read.data ?? null),
    pending: results.some((read: r<SelectionRead>) => read.isPending),
  };
}

/**
 * The Space this chat is in: the person's active Spaces' chat selections are
 * read (they are kept with the group's own data, so a change reads them
 * again) and the first that holds the chat names it.
 */
export function useChatSpace(
  paid: Extract<PaidAccount, { kind: "ready" }>,
  chatKey: string,
): ChatSpace {
  const { account } = paid;
  const groups = usePaidGroups(paid);
  const active = useMemo(
    () =>
      groups.items.filter((group: r<GroupItem>) => group.status === "active"),
    [groups.items],
  );
  const reads = useQueries({
    queries: active.map((group: r<GroupItem>) =>
      spaceChatsQuery(account.api.client, account.userId, group.groupId),
    ),
    combine: combineSpaceReads,
  });
  return useMemo(
    () => chatSpaceOf(chatKey, active, reads, groups.pending),
    [chatKey, active, reads, groups.pending],
  );
}

/** Opens a URL scheme: false when no installed app handles it, an error for anything else. */
async function launchUrl(url: string): Promise<boolean> {
  try {
    await Linking.openURL(url);
    return true;
  } catch (error) {
    if (isNoHandler(error)) return false;
    throw error;
  }
}

const OPENERS: SourceOpeners = {
  whatsapp: async () => (await appPlatform.openWhatsApp({})).opened,
  url: launchUrl,
};

/** Opens the chat's source app (its launch scheme; no link into the chat is documented). */
export function useOpenSourceApp(network: SourceNetwork) {
  return useMutation({
    mutationFn: () => openSourceApp(network, OPENERS),
    onError: (error: unknown) => Sentry.captureException(error),
  });
}
