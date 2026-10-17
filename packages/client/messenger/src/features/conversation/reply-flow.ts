import type { TimelineEvent } from "@common/contracts/native/read-model";
import type { SourceMessageRef } from "@common/contracts/source";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useWindowDimensions } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ComposerModel } from "../composer/hooks/useComposer";
import type { ScrollHandlers } from "../media/api";
import type { SuggestionScope } from "../suggestions/api";
import type { SuggestionTarget } from "../suggestions/requests";
import type { BottomAnchor } from "./anchor";
import { ABOVE_COMPOSER } from "./floating";
import { messageRowIndex, type TimelineRow } from "./bubbles";
import { useLatest } from "./latest";
import type { ReplyableTarget } from "./replyable";
import {
  collapseOnDrag,
  useReplySheet,
  type ReplySheet,
  type SheetOpener,
} from "./reply-sheet";
import { openSheetFor, replyTo } from "./reply-start";
import { sheetHeight } from "./sheet-detents";

type FlowInput = {
  sheet: ReplySheet;
  composer: ComposerModel;
  events: readonly r<TimelineEvent>[];
  replyable: ReadonlyMap<string, ReplyableTarget>;
  scope: SuggestionScope | null;
};

/**
 * How a reply starts (see `reply-start.ts`), as stable callbacks the timeline's
 * rows can hold: `openSheet` for the inline card, the wand and the menu, and
 * `reply` for the long-press menu's Reply.
 */
function useReplyFlow(input: r<FlowInput>): {
  opener: SheetOpener;
  openSheet: (target: r<SuggestionTarget>, refine?: boolean) => void;
  reply: (event: r<TimelineEvent>) => void;
} {
  const { sheet } = input;
  const latest = useLatest(input);
  const openSheet = useCallback(
    (target: r<SuggestionTarget>, refine = false) =>
      openSheetFor(latest.current, latest.current.events, target, refine),
    [latest],
  );
  const reply = useCallback(
    (event: r<TimelineEvent>) => replyTo(latest.current, latest.current, event),
    [latest],
  );
  const openKey = sheet.state.target?.targetKey ?? null;
  const opener = useMemo(
    () => ({
      openKey,
      open: (target: r<SuggestionTarget>) => openSheet(target),
    }),
    [openKey, openSheet],
  );
  return { opener, openSheet, reply };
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

type RevealInput = {
  sheet: ReplySheet;
  anchor: BottomAnchor;
  rows: readonly r<TimelineRow>[];
  /** From the list's bottom edge to the sheet's top edge, with the room above the sheet. */
  clearance: number;
};

/**
 * Lifts the message above the open sheet: the timeline scrolls so the message
 * sits just above the sheet's top edge, and again when the sheet is expanded.
 * The original bubble is the one in the timeline; nothing is drawn twice.
 */
function useRevealAboveSheet(input: r<RevealInput>): void {
  const { target, collapsed } = input.sheet.state;
  useEffect(() => {
    if (target === null || collapsed) return;
    const index = messageRowIndex(input.rows, target.messageId);
    if (index >= 0) input.anchor.reveal(index, input.clearance);
  }, [target?.targetKey, collapsed]);
}

type UiInput = {
  composer: ComposerModel;
  events: readonly r<TimelineEvent>[];
  replyable: ReadonlyMap<string, ReplyableTarget>;
  scope: SuggestionScope | null;
  /** The timeline's own scroll handlers, which a drag also collapses the sheet through. */
  scroll: ScrollHandlers;
  keyboard: boolean;
};

/**
 * The reply sheet and how the conversation drives it: its state, how a reply
 * opens it, the timeline's scroll handlers that collapse it, and the two
 * things that put it away: the reply ending, and the keyboard (which leaves no
 * room for the full sheet, so it collapses to the strip, unless the person is
 * typing the refine prompt, which lives in the sheet).
 */
export function useReplyUi(input: r<UiInput>) {
  const sheet = useReplySheet();
  const flow = useReplyFlow({
    sheet,
    composer: input.composer,
    events: input.events,
    replyable: input.replyable,
    scope: input.scope,
  });
  const { scroll } = input;
  const { collapse } = sheet;
  const refining = sheet.state.refine;
  const handlers = useMemo(
    () => collapseOnDrag(scroll, collapse),
    [scroll, collapse],
  );
  useCloseWhenReplyEnds(sheet, input.composer.replyTo);
  // The refine prompt is in the sheet, so typing it keeps the sheet (compact, above the keyboard).
  useEffect(() => {
    if (input.keyboard && !refining) collapse();
  }, [input.keyboard]);
  // The sheet covers the composer, so a keyboard left up from typing there goes when the sheet opens (the refine prompt asks for its own).
  const opened = sheet.state.target?.targetKey ?? null;
  useEffect(() => {
    if (opened !== null && !refining) void KeyboardController.dismiss();
  }, [opened]);
  return { sheet, flow, handlers };
}

/**
 * The room the open sheet or strip takes from the timeline. The sheet is the
 * platform's own, anchored to the screen's bottom, so its height is known from
 * its detent and the screen's: the timeline pads its content to end above it
 * (`inset`: what reaches past the composer's own room), and the message is
 * lifted above it.
 */
export function useTray(
  input: r<Omit<RevealInput, "clearance"> & { bottom: number }>,
) {
  const screen = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { target, collapsed } = input.sheet.state;
  const clearance =
    target === null
      ? 0
      : sheetHeight(collapsed, screen, insets.bottom) + ABOVE_COMPOSER;
  useRevealAboveSheet({
    sheet: input.sheet,
    anchor: input.anchor,
    rows: input.rows,
    clearance,
  });
  return { inset: Math.max(0, clearance - input.bottom) };
}
