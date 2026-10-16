import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { CanonicalChatRef } from "@common/contracts/source";
import { useCallback, useMemo, useState } from "react";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import type { DraftStore } from "../../data/drafts";
import { useComposer } from "../composer/hooks/useComposer";
import { useScrollIdle } from "../media/api";
import { bottomAnchor } from "./anchor";
import { useReplyableTargets, useTimeline } from "./api";
import { timelineRows, type MessageRow, type TimelineRow } from "./bubbles";
import { MessageItem } from "./components/MessageItem";
import { useItemEnv, useSuggestionScope } from "./env";
import { useFloatingLayout } from "./floating";
import { useMemoryWindow } from "./memory-window";
import type { MenuPress } from "./message-menu";
import { sheetMessage } from "./replied";
import { useReplyUi, useTray } from "./reply-flow";
import { refineTarget } from "./targets";

export type ConversationProps = {
  account: LinkedLocalAccount;
  chat: CanonicalChatRef;
  /** The read model's key for this chat. */
  chatKey: string;
  drafts: DraftStore;
  /** The group view the chat is open in; null in All Chats. */
  groupId: string | null;
  /** Whether the chat is a group, from its list row; null when no row has it yet. */
  group: boolean | null;
};

/** The timeline as rows; day labels follow the clock, so it is built again each minute. */
function useTimelineRows(
  events: readonly r<TimelineEvent>[],
  ownId: string,
  group: boolean | null,
): readonly TimelineRow[] {
  const minute = Math.floor(Date.now() / 60_000);
  return useMemo(
    () => timelineRows(events, ownId, Date.now(), group),
    [events, ownId, group, minute],
  );
}

/**
 * Everything one open chat is made of, for the layers the conversation draws:
 * its timeline and composer, the reply sheet and how it is driven, the long-press
 * menu's state, and the room the floating parts take from the timeline.
 */
export function useConversation(props: r<ConversationProps>) {
  const { account, chat, chatKey, groupId } = props;
  const timeline = useTimeline(account.connection, chatKey);
  const composer = useComposer({
    drafts: props.drafts,
    connection: account.connection,
    chat,
    groupId,
  });
  const replyable = useReplyableTargets(groupId, chatKey, timeline.events);
  const scope = useSuggestionScope(props);
  // Photos read only while the timeline is still.
  const scroll = useScrollIdle();
  const layout = useFloatingLayout();
  const { sheet, flow, handlers } = useReplyUi({
    composer,
    events: timeline.events,
    replyable,
    scope,
    scroll: scroll.handlers,
    keyboard: layout.keyboard,
  });
  const [menu, setMenu] = useState<r<MenuPress> | null>(null);
  const env = useItemEnv({
    props,
    scope,
    timeline,
    composer,
    replyable,
    sheet: flow.opener,
    onMessageMenu: setMenu,
  });
  const [anchor] = useState(bottomAnchor);
  const rows = useTimelineRows(timeline.events, account.accountId, props.group);
  const tray = useTray({ sheet, anchor, rows, bottom: layout.bottom });
  const { target } = sheet.state;
  const memories = useMemoryWindow(timeline.events);
  const closeMenu = useCallback(() => setMenu(null), []);
  const renderMessage = useCallback(
    (row: r<MessageRow>) => <MessageItem row={row} env={env} />,
    [env],
  );
  return {
    timeline,
    composer,
    scope,
    scroll,
    layout,
    sheet,
    flow,
    handlers,
    menu,
    closeMenu,
    env,
    anchor,
    memories,
    rows,
    tray,
    renderMessage,
    shown:
      target === null
        ? null
        : sheetMessage(target.messageId, {
            events: timeline.events,
            replies: timeline.replies,
            ownId: account.accountId,
            senders: timeline.senders,
          }),
    refineFor: refineTarget(timeline.events, replyable, composer.replyTo),
  };
}

export type ConversationModel = ReturnType<typeof useConversation>;
