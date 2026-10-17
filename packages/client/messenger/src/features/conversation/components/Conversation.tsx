import { View } from "react-native";
import { MediaReadsOpen } from "../../media/api";
import { replyContext } from "../replied";
import { ComposerTextContext } from "../composer-text";
import { MemoriesProvider } from "../memories";
import {
  useConversation,
  type ConversationModel,
  type ConversationProps,
} from "../model";
import { MessageStateProvider } from "../message-state";
import { RememberProvider } from "../remember";
import { ComposerDock } from "./ComposerDock";
import { RememberNotice } from "./MessageMenu";
import { ReplyTray } from "./ReplyTray";
import { SelectionBar } from "./SelectionBar";
import { SendFooter } from "./SendFooter";
import { Timeline } from "./Timeline";

/** The messages, with the user's sends the chat does not show yet below them. */
function TimelineLayer(
  props: r<{ chat: ConversationProps; model: ConversationModel }>,
) {
  const { model } = props;
  const { timeline, layout } = model;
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
          inset={{
            top: layout.top,
            bottom: layout.timelineBottom + model.tray.inset,
          }}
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

/** What floats over the timeline: the reply sheet or its strip, the composer, what Remember this tells, and Android's selection bar. */
function Floating(
  props: r<{ chat: ConversationProps; model: ConversationModel }>,
) {
  const { model } = props;
  const { composer, timeline, scope, shown, refineFor } = model;
  return (
    <>
      {scope !== null && shown !== null && (
        <ReplyTray
          sheet={model.sheet}
          scope={scope}
          drafts={props.chat.drafts}
          original={shown.original}
          replied={shown.replied}
          bottom={model.layout.bottom}
          keyboard={model.layout.keyboard}
          onPick={composer.setText}
          onHeight={model.tray.setHeight}
        />
      )}
      <ComposerDock
        composer={composer}
        reply={replyContext(
          composer.replyTo,
          timeline.events,
          props.chat.account.accountId,
          timeline.senders,
        )}
        onRefine={
          refineFor === null
            ? null
            : () => model.flow.openSheet(refineFor, true)
        }
        bottom={model.layout.dock}
        onHeight={model.layout.setComposerHeight}
      />
      <RememberNotice
        chat={model.env.chat}
        bottom={model.layout.bottom + model.tray.inset}
      />
      <SelectionBar chat={model.env.chat} />
    </>
  );
}

/**
 * One chat: its timeline, the user's sends the chat does not show yet, and the
 * composer floating over it. The memories of the messages on screen are read
 * for the sparkles, and what each message's menu needs of the chat (reactions,
 * stars, the selection on Android). The inline card's faded suggestion, the
 * menu's Reply and the composer's wand open the reply sheet over the timeline;
 * a long press opens the message's menu. Scrolling the timeline collapses the
 * sheet.
 */
export function Conversation(props: r<ConversationProps>) {
  const model = useConversation(props);
  return (
    <View style={{ flex: 1 }}>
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
            <Floating chat={props} model={model} />
          </MessageStateProvider>
        </RememberProvider>
      </MemoriesProvider>
    </View>
  );
}
