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
};

/**
 * What every message row needs of the chat. It keeps one identity while the
 * chat's own data does not change, so typing in the composer, and collapsing
 * the reply sheet, do not draw the rows again.
 */
export function useItemEnv(input: r<EnvInput>): ItemEnv {
  const { props, scope, timeline, composer, replyable, sheet } = input;
  const latest = useLatest(composer);
  const onFill = useCallback(
    (text: string) => latest.current.setText(text),
    [latest],
  );
  const onSend = useCallback(
    (event: r<TimelineEvent>, text: string) =>
      latest.current.sendReply(event, text),
    [latest],
  );
  const { sends } = composer;
  const { connection, accountId } = props.account;
  const { chatKey } = props;
  const { network } = props.chat;
  return useMemo(
    () => ({
      connection,
      chat: { chatKey, network },
      ownId: accountId,
      replies: timeline.replies,
      senders: timeline.senders,
      replyable,
      scope,
      sends,
      onFill,
      onSend,
      replySheet: sheet,
    }),
    [
      connection,
      accountId,
      chatKey,
      network,
      timeline.replies,
      timeline.senders,
      replyable,
      scope,
      sends,
      onFill,
      onSend,
      sheet,
    ],
  );
}
