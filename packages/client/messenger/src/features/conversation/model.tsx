import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { CanonicalChatRef } from "@common/contracts/source";
import { useCallback, useMemo, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { useWindowDimensions } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { LinkedLocalAccount } from "../../connectors/runtime";
import type { DraftStore } from "../../data/drafts";
import { useComposer } from "../composer/hooks/useComposer";
import { useScrollIdle } from "../media/api";
import {
  holdMenuMessage,
  holdsMenuMessage,
  releaseMenuMessage,
} from "../../../modules/context-preview";
import { endAnchor } from "./end-anchor";
import { useReplyableTargets, useTimeline, type Timeline } from "./api";
import { timelineRows, type MessageRow, type TimelineRow } from "./bubbles";
import { rekeyed, type OneTimeline } from "./one-timeline";
import { useOneTimeline } from "./use-one-timeline";
import { MessageItem } from "./components/MessageItem";
import { useItemEnv, useSuggestionScope } from "./env";
import { useFloatingLayout } from "./floating";
import { sheetLift, sheetRow } from "./lift";
import { NO_DRAFTS } from "./no-drafts";
import { useMemoryWindow } from "./memory-window";
import { useMarkChatRead } from "./mark-read";
import { sheetMessage } from "./replied";
import { useReplyUi } from "./reply-flow";
import type { SheetState } from "./reply-sheet";
import { sheetRoom } from "./use-sheet-drag";
import { useDock, type Dock } from "./useDock";

export type ConversationProps = {
  account: LinkedLocalAccount;
  chat: CanonicalChatRef;
  /** The read model's key for this chat. */
  chatKey: string;
  /** The phone's draft store; null while it is still opening (the composer is then idle, and holds nothing of the chat's draft yet). */
  drafts: DraftStore | null;
  /** The Space the chat is assigned to; null when it is in none. */
  groupId: string | null;
  /** Which Space the chat is in is still being read (the first paint waits for it, within its budget). */
  groupPending: boolean;
  /** Whether the chat is a group, from its list row; null when no row has it yet. */
  group: boolean | null;
};

/** The one timeline as rows (the messages, then the sends the source has not echoed); day labels follow the clock, so it is built again each minute. */
function useTimelineRows(
  merged: r<OneTimeline>,
  group: boolean | null,
): readonly TimelineRow[] {
  const minute = Math.floor(Date.now() / 60_000);
  return useMemo(
    () => rekeyed(timelineRows(merged.events, Date.now(), group), merged.keys),
    [merged, group, minute],
  );
}

/** The app bar's height below the status bar, as the platforms draw it: what the sheet leaves above itself. */
const BAR_HEIGHT = 64;

/**
 * How tall the reply sheet may be now, with the keyboard as it stands
 * (`sheetRoom`). The composer's area is measured with the sheet in it, so the
 * room below the sheet is the area as it last was without the sheet up.
 */
function useSheetHeight(area: number, expanded: boolean): number {
  const below = useRef(area);
  if (!expanded) below.current = area;
  const window = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardState((state) =>
    state.isVisible ? state.height : 0,
  );
  return sheetRoom({
    window: window.height,
    above: insets.top + BAR_HEIGHT,
    below: below.current,
    keyboard,
  });
}

/** The dock and the list's anchor, which leaves the offset to the dock while it moves. */
function useDockAnchor() {
  const dock = useDock();
  const [anchor] = useState(() =>
    endAnchor({
      has: holdsMenuMessage,
      hold: holdMenuMessage,
      release: releaseMenuMessage,
    }),
  );
  // The menu's lifted copy is let go as the screen is left, from the start of its going: it is a window of its own over the app, and stayed over the chat list.
  useFocusEffect(useCallback(() => () => anchor.release(), [anchor]));
  return { dock, anchor };
}

/** The message is held over the sheet from the sheet's own first layout, whose room (its height and gap) is the dock's. */
function heldLift(
  rows: readonly r<TimelineRow>[],
  sheet: r<SheetState>,
  shown: string | null,
  dock: r<Pick<Dock, "sheetRoom">>,
  bottom: number,
) {
  return sheetLift(
    rows,
    sheet,
    dock.sheetRoom === null ? null : shown,
    bottom + (dock.sheetRoom ?? 0),
  );
}

/** The message the reply sheet is for, with the reply it already has; null while no sheet has a target. */
function shownOf(
  target: r<NonNullable<SheetState["target"]>> | null,
  timeline: r<Timeline>,
) {
  return target === null
    ? null
    : sheetMessage(target.messageId, {
        events: timeline.events,
        replies: timeline.replies,
        senders: timeline.senders,
        sendersPending: timeline.sendersPending,
      });
}

/**
 * Everything one open chat is made of, for the layers the conversation draws:
 * its timeline and composer, the reply sheet and how it is driven, and the room
 * the floating parts take from the timeline.
 */
export function useConversation(props: r<ConversationProps>) {
  const { account, chat, chatKey, groupId } = props;
  const timeline = useTimeline(account.connection, chatKey);
  useMarkChatRead(account.connection, chatKey, timeline.events);
  const composer = useComposer({
    drafts: props.drafts ?? NO_DRAFTS,
    connection: account.connection,
    chat,
    groupId,
  });
  const { targets: replyable, pending: replyablePending } = useReplyableTargets(
    groupId,
    chatKey,
    timeline.events,
  );
  const scope = useSuggestionScope(props);
  // Photos read only while the timeline is still.
  const scroll = useScrollIdle();
  const layout = useFloatingLayout(composer.text, true);
  const { dock, anchor } = useDockAnchor();
  const { sheet, flow, handlers } = useReplyUi({
    chatKey,
    composer,
    events: timeline.events,
    replyable,
    scope,
    focusLater: dock.afterArrival,
    scroll: scroll.handlers,
  });
  const merged = useOneTimeline({ account, chat, chatKey, timeline, composer });
  const env = useItemEnv({
    props,
    scope,
    timeline,
    composer,
    replyable,
    sheet: flow.opener,
    pending: merged.pending,
  });
  const rows = useTimelineRows(merged, props.group);
  const sheetHeight = useSheetHeight(layout.bottom, sheet.state.expanded);
  const { target } = sheet.state;
  // The target whose sheet has measured itself: from then, `layout.bottom` holds the sheet.
  const [sheetShown, setSheetShown] = useState<string | null>(null);
  const memories = useMemoryWindow(timeline.events);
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
    env,
    anchor,
    memories,
    waitingFor: {
      senders: timeline.sendersPending,
      group: props.groupPending,
      replyable: replyablePending,
    },
    rows,
    merged,
    sheetHeight,
    setSheetShown,
    dock,
    lift: heldLift(rows, sheet.state, sheetShown, dock, layout.bottom),
    heldRow: sheetRow(rows, sheet.state),
    renderMessage,
    shown: shownOf(target, timeline),
  };
}

export type ConversationModel = ReturnType<typeof useConversation>;
