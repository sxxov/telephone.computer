import type { ReactNode } from "react";
import type { IconName } from "../../../icons";
import type { Action, MenuItem } from "../../../primitives/vocabulary";

/** A line above the composer: what waits (`warning`) or what went wrong (`destructive`). */
type ComposerNotice = {
  key: string;
  text: string;
  tone: "warning" | "destructive";
  /** The tone's own glyph when left out. */
  icon?: IconName;
  /** One quiet action under the words: "Try now". */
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
  /**
   * The reply's strip or sheet, the one reply indicator, in a slot above the rest of the composer and out of its flow: the dock's
   * height is the row's and the notices' only, and what the slot holds takes the room the screen gives it (UL-71 S2).
   */
  strip?: ReactNode;
  /** The slot's height with its gap above the row, from its layout: the room a sheet takes, which the screen's dock moves the list by. */
  onSlotLayout?: (height: number) => void;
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
  | "onSend"
  | "sendLabel"
  | "attach"
>;
