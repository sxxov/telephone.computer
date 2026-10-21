import type { ReactElement, ReactNode } from "react";
import { Timeline as MessageList } from "../../../ui";
import type { BottomAnchor } from "../anchor";
import type { MessageRow, TimelineRow } from "../bubbles";
import type { SheetLift } from "../lift";
import type { DragHandlers } from "../reply-sheet";

export type TimelineProps = {
  /** Oldest first; the list opens at the newest, at the bottom. */
  rows: readonly TimelineRow[];
  loading: boolean;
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
  footer: ReactElement | null;
  /** Keeps the newest rows in view as content grows below a list that shows its end. */
  anchor: BottomAnchor;
  /** Where content starts below the floating header, and ends above the floating composer. */
  inset: { top: number; bottom: number };
  /** How much less than its own height the keyboard lifts the list. */
  keyboardOffset: number;
  /** The reply sheet's message, held floating over the sheet; null while the sheet is down. */
  lift: SheetLift | null;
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
  if (props.loading || props.loadingOlder) return { text: "Loading messages…" };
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
      footer={props.footer}
      anchor={props.anchor}
      inset={props.inset}
      keyboardOffset={props.keyboardOffset}
      lift={props.lift}
    />
  );
}
