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

/** The refine button inside the field. */
type ComposerRefine = {
  /** What a screen reader says for the button: "Refine with a prompt". */
  label: string;
  /** Opens the refine panel; null while there is nothing to refine for, which leaves the wand switched off. */
  onPress: (() => void) | null;
};

export type ComposerProps = {
  text: string;
  onChange: (text: string) => void;
  /** What the empty field says and a screen reader names it: "Message". */
  placeholder: string;
  /** The chat cannot be written to from here: the field and every button are off. */
  disabled?: boolean;
  /** Send is on: there is something to send. Sending is always a tap on it. */
  canSend: boolean;
  onSend: () => void;
  /** What a screen reader says for Send: "Send". */
  sendLabel: string;
  /** The Attach button; left out, or with no items while enabled, there is none. */
  attach?: ComposerAttach;
  /** The refine button; left out, there is none. */
  refine?: ComposerRefine;
  attachment?: ComposerAttachment;
  /** What the person is told above the row, one callout each. */
  notices?: readonly ComposerNotice[];
  /** The reply's strip, the one reply indicator, above the rest of the composer. */
  strip?: ReactNode;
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
  | "canSend"
  | "onSend"
  | "sendLabel"
  | "attach"
  | "refine"
>;
