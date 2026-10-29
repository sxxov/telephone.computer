import type { LocalConnection } from "@common/contracts/connector";
import { NATIVE_SEND_PAGE_MAX } from "@common/contracts/limits";
import type { LocalChange } from "@common/contracts/native/read-model";
import type {
  ListSendsResponse,
  ReadReplyTargetResponse,
  ReadSendCapabilityResponse,
} from "@common/contracts/native/send";
import type {
  CanonicalChatRef,
  SourceMessageRef,
} from "@common/contracts/source";
import * as Sentry from "@sentry/react-native";
import {
  infiniteQueryOptions,
  useInfiniteQuery,
  useQuery,
} from "@tanstack/react-query";
import * as Crypto from "expo-crypto";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { AppState, type AppStateStatus } from "react-native";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { useAccountStatuses } from "../connections/account-status-api";
import type { ComposerDraft, DraftStore } from "../../data/drafts";
import { useReadModel } from "../../native/context";
import { sendCapabilityQuery } from "../../native/queries";
import {
  readModelKeys,
  unopenedConnection,
  type ReadConnection,
  type ReadModel,
} from "../../native/read-model";
import { seedLines } from "../../ui/fields/messageLines";
import { NO_CAPABILITY } from "./capability";
import type { LiveSend } from "./live-send";
import { Outbox, type DeliveryNote, type SendBridge } from "./outbox";

const outboxes = new WeakMap<r<DraftStore>, Outbox>();

/**
 * The process's one outbox for the phone's drafts: sends outlive the screen
 * that started them (connector lifetime stays outside React mounts).
 */
function outboxFor(drafts: r<DraftStore>, bridge: r<SendBridge>): Outbox {
  const existing = outboxes.get(drafts);
  if (existing !== undefined) return existing;
  const outbox = new Outbox(
    drafts,
    bridge,
    () => Crypto.randomUUID(),
    (error: unknown) => Sentry.captureException(error),
  );
  outboxes.set(drafts, outbox);
  return outbox;
}

export function useOutbox(drafts: r<DraftStore>): Outbox {
  return outboxFor(drafts, useReadModel().bridge);
}

/** One owner's draft for one chat, kept current with the draft store. */
export function useDraft(
  drafts: r<DraftStore>,
  owner: string,
  chat: r<CanonicalChatRef>,
): r<ComposerDraft> {
  const draft = useSyncExternalStore(
    (listener: () => void) => drafts.subscribe(listener),
    () => drafts.read(owner, chat),
  );
  // The lines the draft was read to be, kept with it, are what its field is in its first frame (`firstFrameLines`).
  seedLines(draft.lines);
  return draft;
}

export function useDeliveryNote(
  outbox: Outbox,
  owner: string,
  chat: r<CanonicalChatRef>,
): DeliveryNote | null {
  return useSyncExternalStore(
    (listener: () => void) => outbox.subscribe(listener),
    () => outbox.note(owner, chat),
  );
}

/** The chat's latest send as the outbox knows it: on its way from the tap, then the runtime's record. */
export function useLiveSend(
  outbox: Outbox,
  owner: string,
  chat: r<CanonicalChatRef>,
): r<LiveSend> | null {
  return useSyncExternalStore(
    (listener: () => void) => outbox.subscribe(listener),
    () => outbox.live(owner, chat),
  );
}

/**
 * Delivers the phone's waiting sends when a connection opens, when the app
 * returns to the foreground, when the connector reports a change, which
 * includes the source coming back, and when an account the platform policy
 * held back (a rate limit's wait, a lifted restriction) is held no more.
 * Nothing polls.
 */
export function useOutboxDelivery(
  drafts: r<DraftStore> | undefined,
  accounts: readonly r<LinkedLocalAccount>[],
): void {
  const readModel = useReadModel();
  const outbox =
    drafts === undefined ? null : outboxFor(drafts, readModel.bridge);
  const connections = useMemo(
    () => accounts.map((account: r<LinkedLocalAccount>) => account.connection),
    [accounts],
  );
  const deliverRecovered = useCallback((): void => {
    if (outbox !== null) void outbox.flush(connections);
  }, [outbox, connections]);
  useAccountStatuses(accounts, deliverRecovered);
  useEffect(() => {
    if (outbox === null) return;
    const flush = (): void => void outbox.flush(connections);
    flush();
    const changes = readModel.subscribe((_change: r<LocalChange>) => flush());
    const foreground = AppState.addEventListener(
      "change",
      (state: AppStateStatus) => {
        if (state === "active") flush();
      },
    );
    return () => {
      changes.remove();
      foreground.remove();
    };
  }, [outbox, connections, readModel]);
}

/** One chat's saved sends, newest first, older pages on request. */
function sendsQuery(
  readModel: ReadModel,
  connection: r<ReadConnection>,
  chatKey: string,
  chat: r<CanonicalChatRef>,
) {
  return infiniteQueryOptions({
    queryKey: readModelKeys.sends(connection, chatKey),
    queryFn: ({ pageParam }: r<{ pageParam: string | null }>) =>
      readModel.bridge.listSends({
        network: connection.network,
        connectionId: connection.connectionId,
        generation: connection.generation,
        accountId: chat.accountId,
        conversationId: chat.conversationId,
        limit: NATIVE_SEND_PAGE_MAX,
        ...(pageParam === null ? {} : { beforeSeq: pageParam }),
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: r<ListSendsResponse>) => last.nextBeforeSeq,
    // Change events naming the chat read them again.
    staleTime: Infinity,
  });
}

export function useSends(
  connection: r<LocalConnection> | null,
  chatKey: string,
  chat: r<CanonicalChatRef>,
) {
  const readModel = useReadModel();
  return useInfiniteQuery({
    ...sendsQuery(
      readModel,
      connection ?? unopenedConnection(chat.network),
      chatKey,
      chat,
    ),
    enabled: connection !== null,
  });
}

/**
 * What one chat takes from the app: the runtime's read of its room features
 * and its account's login (M15). Until it answers the capability is nothing,
 * and `isKnown` is false: "not known yet" is not "no" (OWN-6), so the composer
 * draws itself as it will for a chat that takes messages and only a known
 * "no" says that sending is not available. A change naming the chat reads it
 * again, so a chat the source has just made room for gets its composer.
 */
export function useSendCapability(
  connection: r<ReadConnection>,
  chatKey: string,
  chat: r<CanonicalChatRef>,
): { capability: r<ReadSendCapabilityResponse>; isKnown: boolean } {
  const readModel = useReadModel();
  const { data } = useQuery(
    sendCapabilityQuery(readModel, connection, chatKey, chat),
  );
  return { capability: data ?? NO_CAPABILITY, isKnown: data !== undefined };
}

/** The draft reply a reply target names, or null when it cannot be one. */
export function replySource(
  chat: r<CanonicalChatRef>,
  messageId: string,
  target: r<ReadReplyTargetResponse>,
): SourceMessageRef | null {
  if (target.kind !== "observed" || !target.canReply) return null;
  return {
    chat,
    messageId,
    ...(target.partId === null ? {} : { partId: target.partId }),
    ...(target.revisionId === null ? {} : { revisionId: target.revisionId }),
  };
}
