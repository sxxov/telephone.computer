import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { SourceMessageRef } from "@common/contracts/source";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { BackHandler } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { SHEET_COLLAPSE_DRAG } from "../../limits";
import type { ComposerModel } from "../composer/hooks/useComposer";
import type { ScrollHandlers } from "../media/api";
import type { SuggestionScope } from "../suggestions/api";
import type { SuggestionTarget } from "../suggestions/requests";
import { useLatest } from "./latest";
import type { ReplyableTarget } from "./replyable";
import {
  collapseAfterScroll,
  useReplySheet,
  type ReplySheet,
  type SheetOpener,
} from "./reply-sheet";
import { openSheetFor, quoteReply, replyTo } from "./reply-start";

type FlowInput = {
  sheet: ReplySheet;
  /** Where a swipe's focus of the field waits for the strip (`Dock.afterArrival`). */
  focusLater: (focus: () => void) => void;
  composer: ComposerModel;
  events: readonly r<TimelineEvent>[];
  replyable: ReadonlyMap<string, ReplyableTarget>;
  scope: SuggestionScope | null;
};

/**
 * How a reply starts (see `reply-start.ts`), as stable callbacks the timeline's
 * rows can hold: `openSheet` for the inline group's faded suggestion and the
 * wand, and `reply` for the menus' Reply and a swipe to reply.
 */
function useReplyFlow(input: r<FlowInput>): {
  opener: SheetOpener;
  openSheet: (target: r<SuggestionTarget>, ask?: boolean) => void;
  reply: (event: r<TimelineEvent>) => void;
  quote: (event: r<TimelineEvent>) => void;
} {
  const { sheet } = input;
  const latest = useLatest(input);
  const openSheet = useCallback(
    (target: r<SuggestionTarget>, ask = false) =>
      openSheetFor(latest.current, latest.current.events, target, ask),
    [latest],
  );
  const reply = useCallback(
    (event: r<TimelineEvent>) => replyTo(latest.current, latest.current, event),
    [latest],
  );
  // A swipe to reply is WhatsApp's: the message is quoted in the strip above the composer and the field takes the keyboard. It opens
  // no sheet: the sheet stays on the inline suggestions and the strip's own control (ui.md 3.4, C150).
  const quote = useCallback(
    (event: r<TimelineEvent>) =>
      quoteReply(latest.current.composer, event, latest.current.focusLater),
    [latest],
  );
  const up = sheet.state.expanded ? sheet.state.target : null;
  const expandedKey = up?.targetKey ?? null;
  const expandedId = up?.messageId ?? null;
  const { collapse, select } = sheet;
  const opener = useMemo(
    () => ({
      expandedKey,
      expandedId,
      open: (target: r<SuggestionTarget>) => openSheet(target),
      select,
      collapse,
    }),
    [expandedKey, expandedId, openSheet, select, collapse],
  );
  return { opener, openSheet, reply, quote };
}

/**
 * The sheet goes when the reply it belongs to ends: the reply context is
 * dropped (Cancel reply), or the reply is sent.
 */
function useCloseWhenReplyEnds(
  sheet: ReplySheet,
  replyTo: r<SourceMessageRef> | null,
): void {
  const had = useRef(false);
  const { close } = sheet;
  useEffect(() => {
    if (replyTo !== null) {
      had.current = true;
      return;
    }
    if (!had.current) return;
    had.current = false;
    close();
  }, [replyTo === null, close]);
}

/** Android's Back shrinks the sheet back while it is up, before it leaves the chat. */
function useBackCollapses(expanded: boolean, collapse: () => void): void {
  useEffect(() => {
    if (!expanded) return undefined;
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      collapse();
      return true;
    });
    return () => listener.remove();
  }, [expanded, collapse]);
}

type UiInput = {
  chatKey: string;
  composer: ComposerModel;
  events: readonly r<TimelineEvent>[];
  replyable: ReadonlyMap<string, ReplyableTarget>;
  scope: SuggestionScope | null;
  /** Where a swipe's focus of the field waits for the strip (`Dock.afterArrival`). */
  focusLater: (focus: () => void) => void;
  /** The timeline's own scroll handlers, which a long scroll also shrinks the sheet through. */
  scroll: ScrollHandlers;
};

/**
 * The reply sheet and how the conversation drives it (C137): its state, how a
 * reply opens it, and what shrinks it back into its strip: a scroll of the
 * timeline of about 300 points, Android's Back, and (in the sheet) a drag down
 * or a tap on its handle or message. The reply ending (the reply context
 * dropped, or sent) ends it. A keyboard left up from the composer goes when
 * the sheet opens, so its suggestions show; the wand opens it on its Ask
 * field, which takes the keyboard itself.
 */
export function useReplyUi(input: r<UiInput>) {
  const sheet = useReplySheet(input.chatKey);
  const flow = useReplyFlow({
    sheet,
    composer: input.composer,
    events: input.events,
    replyable: input.replyable,
    scope: input.scope,
    focusLater: input.focusLater,
  });
  const { scroll } = input;
  const { collapse } = sheet;
  const handlers = useMemo(
    () => collapseAfterScroll(scroll, collapse, SHEET_COLLAPSE_DRAG),
    [scroll, collapse],
  );
  useCloseWhenReplyEnds(sheet, input.composer.replyTo);
  useBackCollapses(sheet.state.expanded, collapse);
  const opened = flow.opener.expandedKey;
  const asking = sheet.state.ask;
  useEffect(() => {
    if (opened !== null && !asking) void KeyboardController.dismiss();
  }, [opened]);
  return { sheet, flow, handlers };
}
