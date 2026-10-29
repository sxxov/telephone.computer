import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { CanonicalChatRef } from "@common/contracts/source";
import { useCallback, useMemo } from "react";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import type { ComposerModel } from "../composer/hooks/useComposer";
import type { SuggestionScope } from "../suggestions/api";
import type { Timeline as Read } from "./api";
import type { ItemEnv } from "./components/MessageItem";
import type { SheetOpener } from "./reply-sheet";
import { useLatest } from "./latest";
import type { BottomAnchor } from "./anchor";

/** What the conversation knows of its chat. */
type ChatProps = {
  account: LinkedLocalAccount;
  chat: CanonicalChatRef;
  /** The read model's key for this chat. */
  chatKey: string;
  /** The Space the chat is assigned to; null when it is in none. */
  groupId: string | null;
};

/** The paid group view's suggestion scope for this chat; null outside one. */
export function useSuggestionScope(
  props: r<ChatProps>,
): SuggestionScope | null {
  const { account, chat, chatKey, groupId } = props;
  return useMemo(
    () =>
      groupId === null
        ? null
        : { groupId, chatKey, connection: account.connection, chat },
    [groupId, chatKey, account.connection, chat],
  );
}

type EnvInput = {
  props: ChatProps;
  scope: SuggestionScope | null;
  timeline: Read;
  composer: ComposerModel;
  replyable: ItemEnv["replyable"];
  sheet: SheetOpener;
  /** The sends the source has not echoed, by row key (`oneTimeline`). */
  pending: ItemEnv["pending"];
  /** The list's anchor, which a late group arms so the list glides to its new end. */
  anchor: r<Pick<BottomAnchor, "arm">>;
};

/**
 * What every message row needs of the chat. It keeps one identity while the
 * chat's own data does not change, so typing in the composer, and collapsing
 * the reply sheet, do not draw the rows again.
 */
export function useItemEnv(input: r<EnvInput>): ItemEnv {
  const {
    props,
    scope,
    timeline,
    composer,
    replyable,
    sheet,
    pending,
    anchor,
  } = input;
  const latest = useLatest(composer);
  const onFill = useCallback(
    (event: r<TimelineEvent>, text: string) =>
      latest.current.fillReply(event, text),
    [latest],
  );
  const onRetry = useCallback(() => latest.current.send(), [latest]);
  const onLateGroup = useCallback(() => anchor.arm(), [anchor]);
  const { connection } = props.account;
  const { chatKey } = props;
  const { network } = props.chat;
  return useMemo(
    () => ({
      connection,
      chat: { chatKey, network },
      replies: timeline.replies,
      senders: timeline.senders,
      sendersPending: timeline.sendersPending,
      quotesPending: timeline.quotesPending,
      replyable,
      scope,
      onFill,
      replySheet: sheet,
      pending,
      onRetry,
      onLateGroup,
    }),
    [
      connection,
      chatKey,
      network,
      timeline.replies,
      timeline.senders,
      timeline.sendersPending,
      timeline.quotesPending,
      replyable,
      scope,
      onFill,
      sheet,
      pending,
      onRetry,
      onLateGroup,
    ],
  );
}
