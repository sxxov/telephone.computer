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
import { ComposerDock, FloatingLayer } from "./ComposerDock";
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
          keyboardOffset={layout.keyboardOffset}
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
 * What floats over the timeline: the composer with the reply sheet's strip
 * above it, and what Remember this tells (one layer that follows the
 * keyboard), and Android's selection bar. The half sheet itself is a route
 * over the conversation, not part of it.
 */
function Floating(
  props: r<{ chat: ConversationProps; model: ConversationModel }>,
) {
  const { model } = props;
  const { composer, timeline, scope, shown, refineFor, layout, sheet } = model;
  return (
    <>
      <FloatingLayer keyboardOffset={layout.keyboardOffset}>
        <ComposerDock
          composer={composer}
          reply={replyContext(
            composer.replyTo,
            timeline.events,
            props.chat.account.accountId,
            timeline.senders,
          )}
          strip={
            scope === null || sheet.state.target === null ? null : (
              <ReplyStrip
                sheet={sheet}
                scope={scope}
                original={shown?.original ?? null}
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
          bottom={layout.dock}
          onHeight={layout.setComposerHeight}
        />
        <RememberNotice
          chat={model.env.chat}
          bottom={layout.bottom + model.tray.inset}
        />
      </FloatingLayer>
      <SelectionBar chat={model.env.chat} />
    </>
  );
}

/**
 * One chat: its timeline, the user's sends the chat does not show yet, and the
 * composer floating over it. The memories of the messages on screen are read
 * for the sparkles, and what each message's menu needs of the chat (reactions,
 * stars, the selection on Android). The inline card's faded suggestion, the
 * menu's Reply and the composer's wand open the reply sheet, a strip above the
 * composer and a half sheet over the timeline; a long press opens the message's
 * menu. Dragging the timeline puts the half sheet away and leaves the strip.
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
