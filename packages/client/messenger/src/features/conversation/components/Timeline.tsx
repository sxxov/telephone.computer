import type { ReactNode } from "react";
import { CONVERSATION_SKELETON_AFTER_MS } from "../../../limits";
import { Timeline as MessageList } from "../../../ui";
import type { EndAnchor } from "../end-anchor";
import type { MessageRow, TimelineRow } from "../bubbles";
import type { SheetLift } from "../lift";
import type { DragHandlers } from "../reply-sheet";
import type { Dock } from "../useDock";

export type TimelineProps = {
  /** Oldest first; the list opens at the newest, at the bottom. */
  rows: readonly TimelineRow[];
  /** The first page and what its first paint holds have arrived (`useFirstPaint`): the list is drawn whole. */
  ready: boolean;
  /** When the screen opened, on the system clock: the list-wide skeleton of a cold open comes this long after (`CONVERSATION_SKELETON_AFTER_MS`). */
  openedAt: number;
  /** Whether the chat is a group, from its list row; null while no row has it yet. */
  group: boolean | null;
  failed: boolean;
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  onRetry: () => void;
  /** The newest and oldest sequences on screen. */
  onVisible: (newest: string, oldest: string) => void;
  /** One message, with its bubble and what goes under it. */
  renderMessage: (row: r<MessageRow>) => ReactNode;
  /** Draws the rows again when it changes: names and memories arrive after the messages. */
  extraData: unknown;
  /** The list's scroll events: a long drag shrinks the reply sheet back. */
  scroll?: DragHandlers;
  /** Keeps the newest rows in view as content grows below a list that shows its end. */
  anchor: EndAnchor;
  /** Where content starts below the floating header, and ends above the floating composer. */
  inset: { top: number; bottom: number };
  /** The room the composer's notices take above its row: the list makes it as they come, on a spring (OWN-2). */
  rise: number;
  /** The room the dock holds for the reply's strip or sheet: written by the dock's moves only. */
  dock: Dock;
  /** How much less than its own height the keyboard lifts the list. */
  keyboardOffset: number;
  /** The reply sheet's message, held floating over the sheet; null while the sheet is down. */
  lift: SheetLift | null;
  /** The reply sheet is up (its first commit on). */
  sheetUp: boolean;
  /** The row of the sheet's message in the rows while the sheet is up. */
  heldRow: number | null;
};

/** What sits above the oldest loaded message: what is happening, or a button that reads on. */
function startOf(props: r<TimelineProps>): {
  text: string;
  onPress?: () => void;
} {
  if (props.failed)
    return {
      text: "Messages could not be read. Try again",
      onPress: props.onRetry,
    };
  // The first page is read under the list's skeleton (`ready`), never under a line of words that the list then replaces (OWN-6).
  if (props.loadingOlder) return { text: "Loading earlier messages…" };
  // Scrolling up reads the next page; the button serves assistive technology.
  if (props.hasOlder)
    return { text: "Earlier messages", onPress: props.onLoadOlder };
  return {
    text:
      props.rows.length === 0
        ? "No messages in this chat on this phone."
        : "Start of this chat on this phone.",
  };
}

/** A message row's kind for the list's recycling: one with an attachment or without. */
function typeOf(row: r<MessageRow>): string {
  return row.event.media === null ? "text" : "media";
}

/**
 * A chat's messages, newest at the bottom, on the kit's `Timeline`: it reads
 * the next older page near the top, keeps the newest rows in view, follows
 * the keyboard and holds the reply sheet's message over the sheet with the
 * rest dimmed.
 */
export function Timeline(props: r<TimelineProps>) {
  return (
    <MessageList<MessageRow>
      rows={props.rows}
      ready={props.ready}
      skeletonAfter={CONVERSATION_SKELETON_AFTER_MS}
      openedAt={props.openedAt}
      group={props.group}
      typeOf={typeOf}
      renderMessage={props.renderMessage}
      extraData={props.extraData}
      start={startOf(props)}
      {...(props.hasOlder && !props.loadingOlder
        ? { onOlder: props.onLoadOlder }
        : {})}
      onVisible={(newest: r<MessageRow>, oldest: r<MessageRow>) =>
        props.onVisible(newest.event.sequence, oldest.event.sequence)
      }
      {...(props.scroll === undefined ? {} : { scroll: props.scroll })}
      footer={null}
      anchor={props.anchor}
      inset={props.inset}
      rise={props.rise}
      dock={props.dock}
      keyboardOffset={props.keyboardOffset}
      lift={props.lift}
      sheetUp={props.sheetUp}
      heldRow={props.heldRow}
    />
  );
}
