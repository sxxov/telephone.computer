import {
  cloneElement,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import type { DraftStore } from "../../../data/drafts";
import { ComposerDock, FloatingLayer } from "../../../ui";
import { ChatComposer } from "./ChatComposer";
import { MediaReadsOpen } from "../../media/api";
import { replyContext } from "../replied";
import { ComposerTextContext } from "../composer-text";
import { MemoriesContext, MemoriesProvider } from "../memories";
import { firstPaintHolds, useFirstPaint } from "../first-paint";
import { useLeaving } from "../leaving";
import { NO_DRAFTS } from "../no-drafts";
import {
  useConversation,
  type ConversationModel,
  type ConversationProps,
} from "../model";
import { MessageStateContext, MessageStateProvider } from "../message-state";
import { COMPOSER_DOCK_ID } from "../view-ids";
import { RememberProvider } from "../remember";
import { useDockEvents, useSheetMeasure } from "../useDock";
import { MemoriesSheet } from "./MemoriesSheet";
import { ReactionPicker } from "./ReactionPicker";
import { RememberNotice } from "./MessageMenu";
import { ReplyStrip } from "./ReplyStrip";
import { SelectionBar } from "./SelectionBar";
import { Timeline } from "./Timeline";

/** The one timeline: the messages, and the user's sends the source has not echoed yet at its end. */
function TimelineLayer(
  props: r<{
    chat: ConversationProps;
    model: ConversationModel;
    openedAt: number;
  }>,
) {
  const { model } = props;
  const { timeline, layout } = model;
  // A selected message's reactions stand above it: the list shows them with it, not under the bar (AD4-19).
  const state = useContext(MessageStateContext);
  const { selection } = state;
  const selected = selection?.event.messageId ?? null;
  // The list is drawn the moment its first local page is in, its senders' names and the newest block's reactions and stars are in
  // (the phone's reads, a few milliseconds after the page and started with it at the tap, `readChatOpening`), and FlashList has
  // drawn rows: the content arrives on the push whole (C146). A read that overruns `FIRST_PAINT_BUDGET_MS` lets the rows
  // draw without it (a name placeholder, a reaction row arriving after, which the anchor rule keeps still).
  // The memories of the newest block are read with them (a short message's sparkle gives it a line, so its size is known at the first paint, LT-1); one that answers after the budget arrives on a spring.
  const memories = useContext(MemoriesContext);
  const ready = useFirstPaint(
    !timeline.loading,
    firstPaintHolds({
      sendersPending: timeline.sendersPending,
      quotesPending: timeline.quotesPending,
      reactionsRead: state.read,
      memoriesPending: memories.pending,
      groupsPending: model.waitingFor.replyable || model.waitingFor.group,
      sendsLoading: false,
    }),
  );
  const { anchor } = model;
  // A send's row is in the list from the tap: the list shows it once it is laid out.
  const sending = model.composer.live?.entry.commandId ?? null;
  useEffect(() => {
    if (sending === null) return;
    // The growth the new row makes is glided, so the whole list rises with it on one spring (C150).
    anchor.arm();
    const frame = requestAnimationFrame(() => anchor.followEnd());
    return () => cancelAnimationFrame(frame);
  }, [sending, anchor]);
  // A send that lands at the end after the first paint (the saved sends answered late, a send from another surface) is growth the glide takes, as a tapped send is: the page is never replaced in one frame (C146).
  const waiting = [...model.merged.pending.keys()].join(" ");
  useEffect(() => {
    if (waiting !== "") anchor.arm();
  }, [waiting, anchor]);
  useEffect(() => {
    if (selected === null) return;
    const index = model.rows.findIndex(
      (row) => row.kind === "message" && row.event.messageId === selected,
    );
    // The selected row's band (its capsule has its own room above it) starts at the bar's edge: no sliver of the message above shows between them.
    if (index >= 0) anchor.reveal(model.rows.length - 1 - index, 0);
  }, [selected, anchor]);
  return (
    <MediaReadsOpen.Provider value={model.scroll.idle}>
      <ComposerTextContext value={model.composer.text}>
        <Timeline
          rows={model.rows}
          ready={ready}
          openedAt={props.openedAt}
          group={props.chat.group}
          failed={timeline.failed}
          hasOlder={timeline.hasOlder}
          loadingOlder={timeline.loadingOlder}
          onLoadOlder={timeline.loadOlder}
          onRetry={timeline.retry}
          onVisible={(newest: string, oldest: string) => {
            // A send the source has not echoed is no message of the phone's read: the newest message stands for it.
            const real = model.merged.rowSequences.has(newest)
              ? model.merged.newest
              : newest;
            if (real === null || model.merged.rowSequences.has(oldest)) return;
            timeline.onVisible(real, oldest);
            model.memories.onVisible(real, oldest);
          }}
          renderMessage={model.renderMessage}
          extraData={model.env}
          scroll={model.handlers}
          anchor={model.anchor}
          inset={{ top: layout.top, bottom: layout.timelineBottom }}
          rise={layout.rise}
          dock={model.dock}
          keyboardOffset={layout.keyboardOffset}
          lift={model.lift}
          sheetUp={sheetIsUp(model.sheet.state, model.scope)}
          heldRow={model.heldRow}
        />
      </ComposerTextContext>
    </MediaReadsOpen.Provider>
  );
}

/** The reply sheet is up (not its strip): a message has its sheet open and the chat has a Space to answer from. */
function sheetIsUp(
  state: r<{ target: unknown; expanded: boolean }>,
  scope: unknown,
): boolean {
  return state.target !== null && scope !== null && state.expanded;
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
    /** The store the composer's draft is in (`NO_DRAFTS` until the phone's own has opened), and whether it is that stand-in. */
    drafts: DraftStore;
    idle: boolean;
    onSelectionEnd: () => void;
  }>,
) {
  const { model, drafts } = props;
  const { composer, timeline, scope, shown, layout, sheet } = model;
  // The sheet's Ask field has the keyboard or holds text: the composer's row gives way to it.
  const [asking, setAsking] = useState(false);
  // The reply's strip: the sheet while it is up, else the collapsed strip, which is held while it goes back into the field (OWN-2).
  const asSheet = sheetIsUp(sheet.state, scope);
  const { dock } = model;
  const measure = useSheetMeasure(dock, asSheet, model.setSheetShown);
  const live =
    sheet.state.target === null && composer.replyTo === null ? null : (
      <ReplyStrip
        sheet={sheet}
        scope={scope}
        original={shown?.original ?? null}
        replied={shown?.replied ?? null}
        reply={replyContext(
          composer.replyTo,
          timeline.events,
          timeline.senders,
        )}
        drafts={drafts}
        dock={model.dock}
        maxHeight={model.sheetHeight}
        onAsking={setAsking}
        onSheetShown={measure.onShown}
        onFill={composer.setText}
        // Ending the reply ends the sheet with it, and the sheet alone where the chat takes no reply.
        onClose={() => {
          composer.cancelReply();
          sheet.close();
        }}
      />
    );
  // The strip that was last drawn, held while it goes back into the field once its reply has ended.
  const last = useRef<ReactElement<{ leaving?: boolean }> | null>(null);
  if (live !== null) last.current = asSheet ? null : live;
  const leaving = useLeaving(live !== null, !asSheet);
  const shownStrip =
    live ??
    (leaving && last.current !== null
      ? cloneElement(last.current, { leaving: true })
      : null);
  useDockEvents(dock, live !== null, asSheet);
  return (
    <>
      <FloatingLayer keyboardOffset={layout.keyboardOffset}>
        <ComposerDock
          id={COMPOSER_DOCK_ID}
          bottom={layout.dock}
          onHeight={layout.setComposerHeight}
          room={dock.room}
          field={dock.field}
          // The page dims with the sheet's first frame: its panel and the dim are one layer (UL-71-PUSH-5 N3), the hold lifting the message after.
          dimmed={model.lift !== null || asSheet}
          // The phone's draft store is still opening: the composer is drawn and takes no touch until it has (NO_DRAFTS).
          idle={props.idle}
          strip={shownStrip}
          asking={asking && sheet.state.expanded}
          onSlotLayout={measure.onSlotLayout}
        >
          <ChatComposer
            model={composer}
            hideRow={asking && sheet.state.expanded}
            onRowHeight={layout.setRowHeight}
          />
        </ComposerDock>
      </FloatingLayer>
      <RememberNotice chat={model.env.chat} bottom={layout.notice} />
      <SelectionBar chat={model.env.chat} onEnded={props.onSelectionEnd} />
      <MemoriesSheet chat={model.env.chat} />
      <ReactionPicker />
    </>
  );
}

/**
 * One chat: its one timeline (the messages and, at its end, the user's sends the
 * source has not echoed yet) and the composer floating over it. The memories of the messages on screen are read
 * for the sparkles, and what each message's menu needs of the chat (reactions,
 * stars, the selection on Android). The inline group's faded suggestion, the
 * menus' Reply and a swipe to reply open the reply sheet
 * above the composer; a long press opens the message's menu. A scroll of the
 * timeline of about 300 points shrinks the sheet back into its strip.
 * `onSelectionEnd` tells the screen that Android's selection mode, which takes
 * the bar over, has ended.
 */
export function Conversation(
  props: r<
    ConversationProps & { onSelectionEnd: () => void; openedAt: number }
  >,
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
            onQuote={model.flow.quote}
          >
            <TimelineLayer
              chat={props}
              model={model}
              openedAt={props.openedAt}
            />
            <Floating
              chat={props}
              model={model}
              drafts={props.drafts ?? NO_DRAFTS}
              idle={props.drafts === null}
              onSelectionEnd={props.onSelectionEnd}
            />
          </MessageStateProvider>
        </RememberProvider>
      </MemoriesProvider>
    </>
  );
}
