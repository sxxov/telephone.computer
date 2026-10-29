import type { ReadChatFeaturesResponse } from "@common/contracts/native/chat-features";
import type { ReactionCount } from "@common/contracts/native/message-actions";
import type { CanonicalChatRef } from "@common/contracts/source";
import { useQueries } from "@tanstack/react-query";
import type { TimelineEvent } from "@common/contracts/native/read-model";
import { createContext, useMemo, useState, type ReactNode } from "react";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import { useReadModel } from "../../native/context";
import { reactionsQuery, starsQuery } from "../../native/queries";
import { useChatFeatureRead } from "../chats/chat-features";
import { pagesOf } from "./memory-marks";
import type { MenuPress } from "./message-menu";
import {
  useReactToMessage,
  useStarMessage,
  type Reaction,
  type Star,
} from "./message-actions";

/**
 * What a message's menu needs of the chat besides the message: what the chat's
 * source lets the person do, the reactions and stars of the messages on screen
 * (read for the whole window at once, as the memories are, so a bubble's menu
 * is ready before it is pressed), and the one message Android has selected.
 */
export type MessageState = {
  /** The message selection mode has selected on Android; null when none, and always on iOS. */
  readonly selection: r<MenuPress> | null;
  /** Selects a message (a long press on Android), or null ends the selection. */
  readonly select: (press: r<MenuPress> | null) => void;
  /** The message whose reaction picker (every emoji) is open; null when none is. */
  readonly pickingFor: r<MenuPress> | null;
  /** Opens a message's reaction picker (the palette's +), or null closes it. */
  readonly pickReaction: (press: r<MenuPress> | null) => void;
  /** The message whose memories sheet is open; null when none is. */
  readonly memoriesOf: string | null;
  /** Opens a message's memories sheet (its sparkle, the selection bar), or null closes it. */
  readonly openMemories: (messageId: string | null) => void;
  /** The chat sends from this app, so Reply is offered. */
  readonly canReply: boolean;
  /** Reply to a message: the composer's reply context and, in a Space, the reply sheet. */
  readonly reply: (event: r<TimelineEvent>) => void;
  /** A swipe to reply: the message is quoted in the composer's strip and the field takes the keyboard, with no sheet. */
  readonly quote: (event: r<TimelineEvent>) => void;
  readonly features: r<ReadChatFeaturesResponse> | null;
  /** The first reads of the window's reactions and stars have answered, or none is coming: they are in the first paint (OWN-6). */
  readonly read: boolean;
  readonly reactionsOf: (messageId: string) => readonly r<ReactionCount>[];
  readonly isStarred: (messageId: string) => boolean;
  readonly react: (request: r<Reaction>) => void;
  readonly star: (request: r<Star>) => void;
};

const NO_COUNTS: readonly ReactionCount[] = [];

const NOTHING: MessageState = {
  selection: null,
  select: () => undefined,
  pickingFor: null,
  pickReaction: () => undefined,
  memoriesOf: null,
  openMemories: () => undefined,
  canReply: false,
  reply: () => undefined,
  quote: () => undefined,
  features: null,
  read: true,
  reactionsOf: () => NO_COUNTS,
  isStarred: () => false,
  react: () => undefined,
  star: () => undefined,
};

export const MessageStateContext = createContext<MessageState>(NOTHING);

/** What a message opens besides its menu: the picker of every emoji for its reaction, and the sheet of its memories. */
function useOpened() {
  const [pickingFor, pickReaction] = useState<r<MenuPress> | null>(null);
  const [memoriesOf, openMemories] = useState<string | null>(null);
  return { pickingFor, pickReaction, memoriesOf, openMemories };
}

/** Settled: every read that is on has answered (a read that is off, a chat whose source takes neither, is not waited for). */
function answered(
  results: readonly r<{ isPending: boolean; fetchStatus: string }>[],
): boolean {
  return results.every(
    (result) => !(result.isPending && result.fetchStatus !== "idle"),
  );
}

/**
 * Gives the timeline's bubbles what their menus need (see `MessageState`). The
 * reactions are read only where the chat's source takes them, the stars only
 * where it takes stars; a change naming the chat reads them again.
 */
export function MessageStateProvider(
  props: r<{
    account: LinkedLocalAccount;
    chat: CanonicalChatRef;
    chatKey: string;
    /** The visible window's message ids (`memoryWindowIds`). */
    messageIds: readonly string[];
    canReply: boolean;
    onReply: (event: r<TimelineEvent>) => void;
    onQuote: (event: r<TimelineEvent>) => void;
    children: ReactNode;
  }>,
) {
  const { account, chat, chatKey, canReply, onReply, onQuote } = props;
  const [selection, select] = useState<r<MenuPress> | null>(null);
  const { pickingFor, pickReaction, memoriesOf, openMemories } = useOpened();
  const readModel = useReadModel();
  const features = useChatFeatureRead(account.connection, chatKey, chat);
  const key = props.messageIds.join("\n");
  const pages = useMemo(() => pagesOf(props.messageIds), [key]);
  const reactions = useQueries({
    queries: pages.map((ids: readonly string[]) => ({
      ...reactionsQuery(readModel, account.connection, chatKey, ids),
      enabled: (features?.reactions ?? null) !== null,
    })),
  });
  const stars = useQueries({
    queries: pages.map((ids: readonly string[]) => ({
      ...starsQuery(readModel, account.connection, chatKey, ids),
      enabled: features?.star === true,
    })),
  });
  const react = useReactToMessage(account, chat, chatKey);
  const star = useStarMessage(account, chat, chatKey);
  const results = [...reactions, ...stars];
  const read = features !== null && answered(results);
  // A result's `dataUpdatedAt` changes whenever its answer does.
  const readAt = results
    .map((result) => String(result.dataUpdatedAt))
    .join("|");
  const value = useMemo((): MessageState => {
    const counts = new Map<string, readonly r<ReactionCount>[]>();
    for (const result of reactions)
      for (const found of result.data?.messages ?? [])
        counts.set(found.messageId, found.reactions);
    const starred = new Set<string>();
    for (const result of stars)
      for (const id of result.data?.starred ?? []) starred.add(id);
    return {
      selection,
      select,
      pickingFor,
      pickReaction,
      memoriesOf,
      openMemories,
      canReply,
      reply: onReply,
      quote: onQuote,
      features,
      read,
      reactionsOf: (messageId: string) => counts.get(messageId) ?? NO_COUNTS,
      isStarred: (messageId: string) => starred.has(messageId),
      react: react.mutate,
      star: star.mutate,
    };
  }, [
    selection,
    pickingFor,
    memoriesOf,
    canReply,
    onReply,
    onQuote,
    features,
    read,
    readAt,
    react.mutate,
    star.mutate,
  ]);
  return (
    <MessageStateContext value={value}>{props.children}</MessageStateContext>
  );
}
