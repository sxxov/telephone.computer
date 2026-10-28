import type {
  ReadChatFeaturesResponse,
  ReadInviteLinkResponse,
} from "@common/contracts/native/chat-features";
import type {
  GalleryTab,
  ReadGalleryResponse,
} from "@common/contracts/native/gallery";
import type { ReadMembersResponse } from "@common/contracts/native/members";
import type { ReadStarredResponse } from "@common/contracts/native/message-actions";
import type { SourceNetwork } from "@common/contracts/source";
import * as Sentry from "@sentry/react-native";
import {
  keepPreviousData,
  useMutation,
  useQueries,
  useQuery,
} from "@tanstack/react-query";
import { useCallback, useMemo } from "react";
import { Linking } from "react-native";
import { appPlatform } from "../../native/app";
import { useReadModel } from "../../native/context";
import {
  galleryQuery,
  membersQuery,
  profilesQuery,
  starredQuery,
} from "../../native/queries";
import { unopenedConnection } from "../../native/read-model";
import { GALLERY_PAGE, STARRED_PAGE } from "../../limits";
import { shareText } from "../../lib/platform/share";
import { usePagedRead } from "../../lib/query/usePagedRead";
import { dialogs } from "../../ui";
import type { ConversationTarget } from "../conversation/api";
import { useChatFeatureRead } from "../chats/chat-features";
import { memberRefs } from "./members";
import {
  usePaidGroups,
  type PaidAccount,
  type ReadyAccount,
} from "../groups/api";
import type { GroupItem } from "../groups/requests";
import type { Selection } from "../groups/selection";
import { spaceChatsQuery } from "../memories/search-queries";
import { sourceFeaturesOf } from "./features";
import { chatMemoryCountQuery, type MemoryCount } from "./memory-count";
import { linkAddress } from "./gallery";
import { openIfInstalled, openSourceApp, type SourceOpeners } from "./open-app";
import { NO_SOURCE_FEATURES, type SourceFeatures } from "./source-features";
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

/** The person's active Spaces and their chat selections as the reads left them. */
export function useSpaceReads(paid: PaidAccount) {
  const account = paid.kind === "ready" ? paid.account : null;
  const groups = usePaidGroups(paid);
  const spaces = useMemo(
    () =>
      groups.items.filter((group: r<GroupItem>) => group.status === "active"),
    [groups.items],
  );
  const reads = useQueries({
    queries:
      account === null
        ? []
        : spaces.map((group: r<GroupItem>) =>
            spaceChatsQuery(account.api.client, account.userId, group.groupId),
          ),
    combine: combineSpaceReads,
  });
  return { spaces, reads, pending: groups.pending };
}

/**
 * The Space this chat is in: the person's active Spaces' chat selections are
 * read (they are kept with the group's own data, so a change reads them
 * again) and the first that holds the chat names it. Without a signed-in
 * account there are no Spaces, so the chat is in none.
 */
export function useChatSpace(paid: PaidAccount, chatKey: string): ChatSpace {
  const { spaces, reads, pending } = useSpaceReads(paid);
  return useMemo(
    () => chatSpaceOf(chatKey, spaces, reads, pending),
    [chatKey, spaces, reads, pending],
  );
}

const OPENERS: SourceOpeners = {
  whatsapp: async () => (await appPlatform.openWhatsApp({})).opened,
  url: (url: string) => openIfInstalled(Linking, url),
};

/** Opens the chat's source app (its launch scheme; no link into the chat is documented). */
export function useOpenSourceApp(network: SourceNetwork) {
  return useMutation({
    mutationFn: () => openSourceApp(network, OPENERS),
    onError: (error: unknown) => Sentry.captureException(error),
  });
}

/** Asks the source for the group's invite link and hands it to the system's share sheet; says so when there is none. */
async function shareInviteLink(
  read: () => Promise<ReadInviteLinkResponse>,
): Promise<void> {
  const answer = await read();
  if (answer.url === null) {
    await dialogs.tell({
      title: "Couldn't get the invite link",
      message: "Try again in a moment.",
    });
    return;
  }
  await shareText(answer.url);
}

/** The chat as the native reads name it, or null until a chat list page has it. */
function chatOf(target: r<ConversationTarget>) {
  return target.chat?.ref ?? null;
}

/** What the chat's source lets the person do in it; null until the runtime answers. */
function useChatFeatures(
  target: r<ConversationTarget>,
): r<ReadChatFeaturesResponse> | null {
  return useChatFeatureRead(target.connection, target.chatKey, chatOf(target));
}

/**
 * The source features the settings screen shows: what the connector reports
 * for the chat, with the actions that go to the source. Without an answer
 * there are none.
 */
export function useSourceFeatures(
  target: r<ConversationTarget>,
): SourceFeatures {
  const readModel = useReadModel();
  const features = useChatFeatures(target);
  const chat = chatOf(target);
  const { connection } = target;
  const invite = useCallback(() => {
    if (chat === null) return;
    const read = () =>
      readModel.bridge.readInviteLink({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        accountId: chat.accountId,
        conversationId: chat.conversationId,
      });
    void shareInviteLink(read).catch((error: unknown) =>
      Sentry.captureException(error),
    );
  }, [readModel, connection, chat]);
  const exit = useCallback(async () => {
    if (chat === null) return;
    const answer = await readModel.bridge.leaveChat({
      network: connection.network,
      connectionId: connection.connectionId,
      generation: connection.generation,
      accountId: chat.accountId,
      conversationId: chat.conversationId,
    });
    if (answer.outcome !== "done")
      throw new Error(`The source did not take it: ${answer.outcome}`);
  }, [readModel, connection, chat]);
  return useMemo(
    () =>
      features === null
        ? NO_SOURCE_FEATURES
        : sourceFeaturesOf(features, { invite, exit }),
    [features, invite, exit],
  );
}

/**
 * One shelf of the chat's gallery, with the size of all three, a page of
 * `limit` messages at a time. The shelf of an earlier read stays up while a
 * change reads it again.
 */
export function useGallery(
  target: r<ConversationTarget>,
  tab: GalleryTab,
  limit: number = GALLERY_PAGE,
) {
  const readModel = useReadModel();
  return usePagedRead(
    {
      ...galleryQuery(readModel, target.connection, target.chatKey, tab, limit),
      placeholderData: keepPreviousData,
    },
    { pick: (page: r<ReadGalleryResponse>) => page.items },
  );
}

/** A group chat's members, a native page at a time, and the profiles that name the loaded ones. */
export function useChatMembers(target: r<ConversationTarget>) {
  const readModel = useReadModel();
  const members = usePagedRead(
    {
      ...membersQuery(readModel, target.connection, target.chatKey),
      enabled: target.group === true,
    },
    { pick: (page: r<ReadMembersResponse>) => page.members },
  );
  const refs = useMemo(() => memberRefs(members.pages), [members.pages]);
  const profiles = useQuery({
    ...profilesQuery(
      readModel,
      target.group === true
        ? target.connection
        : unopenedConnection("whatsapp"),
      refs,
    ),
    enabled: target.group === true && refs.length > 0,
    placeholderData: keepPreviousData,
  });
  return {
    members,
    profiles: profiles.data ?? [],
    // The members' names are still being read: a row drawn now would show a raw id for one frame (sweep V5).
    profilesPending:
      target.group === true && refs.length > 0 && profiles.isPending,
  };
}

/**
 * A chat's starred messages, newest first, a page at a time, with how many
 * there are; the first page also serves the settings row's count.
 */
export function useStarred(
  target: r<ConversationTarget>,
  limit: number = STARRED_PAGE,
) {
  const readModel = useReadModel();
  return usePagedRead(
    {
      ...starredQuery(readModel, target.connection, target.chatKey, limit),
      placeholderData: keepPreviousData,
    },
    { pick: (page: r<ReadStarredResponse>) => page.events },
  );
}

/** Runs one of the source's leave actions (Exit, Report), if it has it; a failure is reported. */
export function useLeaveAction(action: (() => Promise<void>) | undefined) {
  return useMutation({
    mutationFn: async () => {
      await action?.();
    },
    onError: (error: unknown) => Sentry.captureException(error),
  });
}

/** Opens a gallery link in the system's handler; a failure is reported. */
export function openGalleryLink(url: string): void {
  Linking.openURL(linkAddress(url)).catch((error: unknown) =>
    Sentry.captureException(error),
  );
}
