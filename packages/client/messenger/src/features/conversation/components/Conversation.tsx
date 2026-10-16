import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { CanonicalChatRef } from "@common/contracts/source";
import { useCallback, useMemo, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { LinkedLocalAccount } from "../../../connectors/runtime";
import type { DraftStore } from "../../../data/drafts";
import { useHeaderInset } from "../../../ui/shell/ScreenHeader";
import { useTheme } from "../../../ui/theme/useTheme";
import { useSends } from "../../composer/api";
import {
  useComposer,
  type ComposerModel,
} from "../../composer/hooks/useComposer";
import { useKeyboardOpen } from "../../composer/hooks/useKeyboardOpen";
import { unshownSends } from "../../composer/send-state";
import { MediaReadsOpen, useScrollIdle } from "../../media/api";
import type { SuggestionScope } from "../../suggestions/api";
import type { SuggestionTarget } from "../../suggestions/requests";
import { bottomAnchor } from "../anchor";
import {
  useReplyableTargets,
  useTimeline,
  type Timeline as Read,
} from "../api";
import { timelineRows, type MessageRow, type TimelineRow } from "../bubbles";
import { MemoriesProvider } from "../memories";
import { useMemoryWindow } from "../memory-window";
import { replyContext } from "../replied";
import { ComposerTextContext } from "../composer-text";
import { useLatest } from "../latest";
import { useReplySheet, type ReplySheet } from "../reply-sheet";
import { sendRows } from "../sends";
import { refineTarget } from "../targets";
import { ComposerDock } from "./ComposerDock";
import { TITLE_EXTRA } from "./ConversationHeader";
import { MessageItem, type ItemEnv } from "./MessageItem";
import { SendRows } from "./SendRows";
import { Timeline } from "./Timeline";

type ConversationProps = {
  account: LinkedLocalAccount;
  chat: CanonicalChatRef;
  /** The read model's key for this chat. */
  chatKey: string;
  drafts: DraftStore;
  /** The group view the chat is open in; null in All Chats. */
  groupId: string | null;
};

/** The composer sits this far above the keyboard; otherwise above the home indicator. */
const KEYBOARD_GAP = 8;
/** The room between the newest message and the composer, and between the header's controls and the first message. */
const ABOVE_COMPOSER = 8;
const BELOW_HEADER = 8;

/** The paid group view's suggestion scope for this chat; null outside one. */
function useSuggestionScope(
  props: r<ConversationProps>,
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

/**
 * Where the timeline's content starts and ends: below the floating header and
 * above the floating composer, whose height it measures; and where the
 * composer sits, above the keyboard or the home indicator.
 */
function useFloatingLayout() {
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardOpen();
  const [composerHeight, setComposerHeight] = useState(0);
  const top = useHeaderInset(TITLE_EXTRA) + BELOW_HEADER;
  const dock = keyboard ? KEYBOARD_GAP : Math.max(insets.bottom, KEYBOARD_GAP);
  return {
    top,
    dock,
    bottom: composerHeight + dock + ABOVE_COMPOSER,
    setComposerHeight,
  };
}

type EnvInput = {
  props: ConversationProps;
  timeline: Read;
  composer: ComposerModel;
  replyable: ItemEnv["replyable"];
  replySheet: ReplySheet;
};

/**
 * What every message row needs of the chat. It keeps one identity while the
 * chat's own data does not change, so typing in the composer does not draw
 * the rows again.
 */
function useItemEnv(input: r<EnvInput>): ItemEnv {
  const { props, timeline, composer, replyable, replySheet } = input;
  const scope = useSuggestionScope(props);
  const latest = useLatest(composer);
  const onPick = useCallback(
    (text: string) => latest.current.setText(text),
    [latest],
  );
  // Until the long-press menu (UI-04) offers Reply among its actions, a long press replies.
  const onMessageMenu = useCallback(
    (event: r<TimelineEvent>) => {
      const current = latest.current;
      if (current.sends && !event.removed) current.selectReply(event);
    },
    [latest],
  );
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
      onPick,
      replySheet,
      onMessageMenu,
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
      onPick,
      replySheet,
      onMessageMenu,
    ],
  );
}

/** The timeline as rows; day labels follow the clock, so it is built again each minute. */
function useTimelineRows(
  events: readonly r<TimelineEvent>[],
  ownId: string,
): readonly TimelineRow[] {
  const minute = Math.floor(Date.now() / 60_000);
  return useMemo(
    () => timelineRows(events, ownId, Date.now()),
    [events, ownId, minute],
  );
}

/** The user's sends the chat does not show yet, below the newest message. */
function SendFooter(
  props: r<{
    account: LinkedLocalAccount;
    chat: CanonicalChatRef;
    chatKey: string;
    composer: ComposerModel;
  }>,
) {
  const theme = useTheme();
  const { composer } = props;
  const sends = useSends(props.account.connection, props.chatKey, props.chat);
  const records = useMemo(
    () => unshownSends(sends.data?.pages ?? []),
    [sends.data],
  );
  // Retry sends the draft again: it still holds the latest send when that failed and may be sent.
  const retryable =
    composer.state.kind === "not_sent" &&
    !composer.state.refused &&
    composer.canSend;
  return (
    <SendRows
      rows={sendRows(records, theme.radius, retryable)}
      hasOlder={sends.hasNextPage}
      onLoadOlder={() => void sends.fetchNextPage()}
      onRetry={composer.send}
    />
  );
}

/**
 * One chat: its timeline, the user's sends the chat does not show yet, and the
 * composer floating over it. The memories of the messages on screen are read
 * for the sparkles; the inline card's faded suggestion opens the reply sheet
 * (UI-04) and the wand opens the refine panel.
 */
export function Conversation(props: r<ConversationProps>) {
  const { account, chat, chatKey, groupId } = props;
  const timeline = useTimeline(account.connection, chatKey);
  const composer = useComposer({
    drafts: props.drafts,
    connection: account.connection,
    chat,
    groupId,
  });
  const replyable = useReplyableTargets(groupId, chatKey, timeline.events);
  // The inline cards open it and hide their message's card meanwhile; the sheet is mounted here (UI-04).
  const replySheet = useReplySheet();
  const env = useItemEnv({ props, timeline, composer, replyable, replySheet });
  const [wand, setWand] = useState<r<SuggestionTarget> | null>(null);
  const [anchor] = useState(bottomAnchor);
  const memories = useMemoryWindow(timeline.events);
  // Photos read only while the timeline is still.
  const scroll = useScrollIdle();
  const layout = useFloatingLayout();
  const rows = useTimelineRows(timeline.events, account.accountId);
  const renderMessage = useCallback(
    (row: r<MessageRow>) => <MessageItem row={row} env={env} />,
    [env],
  );
  return (
    <View style={{ flex: 1 }}>
      <MemoriesProvider chatKey={chatKey} messageIds={memories.messageIds}>
        <MediaReadsOpen.Provider value={scroll.idle}>
          <ComposerTextContext value={composer.text}>
            <Timeline
              rows={rows}
              loading={timeline.loading}
              failed={timeline.failed}
              hasOlder={timeline.hasOlder}
              loadingOlder={timeline.loadingOlder}
              onLoadOlder={timeline.loadOlder}
              onRetry={timeline.retry}
              onVisible={(newest: string, oldest: string) => {
                timeline.onVisible(newest, oldest);
                memories.onVisible(newest, oldest);
              }}
              renderMessage={renderMessage}
              extraData={env}
              scroll={scroll.handlers}
              anchor={anchor}
              inset={{ top: layout.top, bottom: layout.bottom }}
              footer={
                <SendFooter
                  account={account}
                  chat={chat}
                  chatKey={chatKey}
                  composer={composer}
                />
              }
            />
          </ComposerTextContext>
        </MediaReadsOpen.Provider>
      </MemoriesProvider>
      <ComposerDock
        drafts={props.drafts}
        connection={account.connection}
        chat={chat}
        chatKey={chatKey}
        composer={composer}
        reply={replyContext(
          composer.replyTo,
          timeline.events,
          account.accountId,
          timeline.senders,
        )}
        wand={wand}
        refineFor={refineTarget(timeline.events, replyable, composer.replyTo)}
        onWand={setWand}
        bottom={layout.dock}
        onHeight={layout.setComposerHeight}
      />
    </View>
  );
}
