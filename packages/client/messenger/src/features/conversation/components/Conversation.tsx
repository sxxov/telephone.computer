import { useContext, useEffect, useState } from "react";
import { ComposerDock, FloatingLayer } from "../../../ui";
import { ChatComposer } from "./ChatComposer";
import { MediaReadsOpen } from "../../media/api";
import { replyContext } from "../replied";
import { ComposerTextContext } from "../composer-text";
import { MemoriesProvider } from "../memories";
import {
  useConversation,
  type ConversationModel,
  type ConversationProps,
} from "../model";
import { MessageStateContext, MessageStateProvider } from "../message-state";
import { COMPOSER_DOCK_ID } from "../view-ids";
import { RememberProvider } from "../remember";
import { MemoriesSheet } from "./MemoriesSheet";
import { RememberNotice } from "./MessageMenu";
import { ReplyStrip } from "./ReplyStrip";
import { SelectionBar } from "./SelectionBar";
import { SendFooter } from "./SendFooter";
import { Timeline } from "./Timeline";

/** The messages, with the user's sends the chat does not show yet below them. */
function TimelineLayer(
  props: r<{ chat: ConversationProps; model: ConversationModel }>,
) {
  const { model } = props;
  const { timeline, layout } = model;
  // A selected message's reactions stand above it: the list shows them with it, not under the bar (AD4-19).
  const { selection } = useContext(MessageStateContext);
  const selected = selection?.event.messageId ?? null;
  const { anchor } = model;
  useEffect(() => {
    if (selected === null) return;
    const index = model.rows.findIndex(
      (row) => row.kind === "message" && row.event.messageId === selected,
    );
    // The selected row's band (its capsule has its own room above it) starts at the bar's edge: no sliver of the message above shows between them.
    if (index >= 0) anchor.reveal(index, 0);
  }, [selected, anchor]);
  return (
    <MediaReadsOpen.Provider value={model.scroll.idle}>
      <ComposerTextContext value={model.composer.text}>
        <Timeline
          rows={model.rows}
          loading={timeline.loading}
          failed={timeline.failed}
          hasOlder={timeline.hasOlder}
          loadingOlder={timeline.loadingOlder}
          onLoadOlder={timeline.loadOlder}
          onRetry={timeline.retry}
          onVisible={(newest: string, oldest: string) => {
            timeline.onVisible(newest, oldest);
            model.memories.onVisible(newest, oldest);
          }}
          renderMessage={model.renderMessage}
          extraData={model.env}
          scroll={model.handlers}
          anchor={model.anchor}
          inset={{ top: layout.top, bottom: layout.timelineBottom }}
          keyboardOffset={layout.keyboardOffset}
          lift={model.lift}
          footer={
            <SendFooter
              account={props.chat.account}
              chat={props.chat.chat}
              chatKey={props.chat.chatKey}
              composer={model.composer}
            />
          }
        />
      </ComposerTextContext>
    </MediaReadsOpen.Provider>
  );
}

/**
 * What floats over the timeline: the composer with the reply above it (the
 * reply sheet, up or as its strip, the one reply indicator), and what
 * Remember this tells (one layer that follows the keyboard), Android's
 * selection bar, and the sheet of a message's memories.
 */
function Floating(
  props: r<{
    chat: ConversationProps;
    model: ConversationModel;
    onSelectionEnd: () => void;
  }>,
) {
  const { model } = props;
  const { composer, timeline, scope, shown, refineFor, layout, sheet } = model;
  const drafts = props.chat.drafts;
  // The sheet's Ask field has the keyboard or holds text: the composer's row gives way to it.
  const [asking, setAsking] = useState(false);
  return (
    <>
      <FloatingLayer keyboardOffset={layout.keyboardOffset}>
        <ComposerDock
          id={COMPOSER_DOCK_ID}
          bottom={layout.dock}
          onHeight={layout.setComposerHeight}
          dimmed={model.lift !== null}
        >
          <ChatComposer
            model={composer}
            strip={
              sheet.state.target === null &&
              composer.replyTo === null ? null : (
                <ReplyStrip
                  sheet={sheet}
                  scope={scope}
                  original={shown?.original ?? null}
                  replied={shown?.replied ?? null}
                  reply={replyContext(
                    composer.replyTo,
                    timeline.events,
                    props.chat.account.accountId,
                    timeline.senders,
                  )}
                  drafts={drafts}
                  maxHeight={model.sheetHeight}
                  onAsking={setAsking}
                  onSheetShown={model.setSheetShown}
                  onFill={composer.setText}
                  // Ending the reply ends the sheet with it, and the sheet alone where the chat takes no reply.
                  onClose={() => {
                    composer.cancelReply();
                    sheet.close();
                  }}
                />
              )
            }
            onRefine={
              refineFor === null
                ? null
                : () => model.flow.openSheet(refineFor, true)
            }
            hideRow={asking && sheet.state.expanded}
          />
        </ComposerDock>
      </FloatingLayer>
      <RememberNotice chat={model.env.chat} bottom={layout.notice} />
      <SelectionBar chat={model.env.chat} onEnded={props.onSelectionEnd} />
      <MemoriesSheet chat={model.env.chat} />
    </>
  );
}

/**
 * One chat: its timeline, the user's sends the chat does not show yet, and the
 * composer floating over it. The memories of the messages on screen are read
 * for the sparkles, and what each message's menu needs of the chat (reactions,
 * stars, the selection on Android). The inline group's faded suggestion, the
 * menus' Reply, a swipe to reply and the composer's wand open the reply sheet
 * above the composer; a long press opens the message's menu. A scroll of the
 * timeline of about 300 points shrinks the sheet back into its strip.
 * `onSelectionEnd` tells the screen that Android's selection mode, which takes
 * the bar over, has ended.
 */
export function Conversation(
  props: r<ConversationProps & { onSelectionEnd: () => void }>,
) {
  const model = useConversation(props);
  return (
    <>
      <MemoriesProvider
        chatKey={props.chatKey}
        messageIds={model.memories.messageIds}
      >
        <RememberProvider chatKey={props.chatKey}>
          <MessageStateProvider
            account={props.account}
            chat={props.chat}
            chatKey={props.chatKey}
            messageIds={model.memories.messageIds}
            canReply={model.composer.canReply}
            onReply={model.flow.reply}
          >
            <TimelineLayer chat={props} model={model} />
            <Floating
              chat={props}
              model={model}
              onSelectionEnd={props.onSelectionEnd}
            />
          </MessageStateProvider>
        </RememberProvider>
      </MemoriesProvider>
    </>
  );
}
