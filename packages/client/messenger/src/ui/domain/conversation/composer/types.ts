import type { DraftLines } from "../../../fields/messageLines";
import type { IconName } from "../../../icons";
import type { Action, MenuItem } from "../../../primitives/vocabulary";

/**
 * A line above the composer: what waits (`warning`: the kit's snackbar, which stands while the wait does) or what went
 * wrong (`destructive`: a callout).
 */
type ComposerNotice = {
  key: string;
  text: string;
  tone: "warning" | "destructive";
  /** A callout's glyph, the tone's own when left out; a `warning` snackbar has none. */
  icon?: IconName;
  /** One action: the snackbar's trailing label ("Try now"), or a callout's quiet button under the words. */
  action?: Action;
};

/** What is attached to the next send, with the way to take it off. */
type ComposerAttachment = {
  label: string;
  icon: IconName;
  /** What a screen reader says for the chip, whose press removes the attachment. */
  accessibilityLabel: string;
  onRemove: () => void;
};

/** The Attach button and the menu it opens: what the chat takes. */
type ComposerAttach = {
  /** What a screen reader says for the button: "Attach". */
  label: string;
  items: readonly MenuItem[];
  onSelect: (key: string) => void;
};

export type ComposerProps = {
  /** The row's own height (the field and its buttons), from its layout: the room above it is the dock's less this. */
  onRowHeight?: (height: number) => void;
  text: string;
  onChange: (text: string) => void;
  /** What the empty field says and a screen reader names it: "Message". */
  placeholder: string;
  /** The chat cannot be written to from here: the field and every button are off. */
  disabled?: boolean;
  /**
   * What the chat takes is not known yet (OWN-6): the row is drawn as it will be for a chat that takes messages, the
   * field enabled and Attach in its place, so nothing changes size when the answer comes.
   */
  pending?: boolean;
  /** How many times the field was asked to take the keyboard; a new count focuses it (a swipe to reply puts the person in the field). */
  focusAsks?: number;
  /** The lines a multi-line draft was read to be, told once read: kept with the draft so it opens at its true height. */
  onLinesRead?: (read: r<DraftLines>) => void;
  /** Send is on: there is something to send. Sending is always a tap on it. */
  canSend: boolean;
  onSend: () => void;
  /** What a screen reader says for Send: "Send". */
  sendLabel: string;
  /** The Attach button; left out, or with no items while enabled, there is none. */
  attach?: ComposerAttach;
  attachment?: ComposerAttachment;
  /** What the person is told above the row, one callout each. */
  notices?: readonly ComposerNotice[];
  /** The reply sheet's Ask field is in use: the row gives way to it, and stays mounted for its draft. */
  asking?: boolean;
};

/** What a row (the part with the buttons and the field) draws, whatever the platform. */
export type ComposerRowProps = Pick<
  ComposerProps,
  | "text"
  | "onChange"
  | "placeholder"
  | "disabled"
  | "pending"
  | "canSend"
  | "focusAsks"
  | "onLinesRead"
  | "onSend"
  | "sendLabel"
  | "attach"
>;
