import type { Action, Layout } from "../primitives/vocabulary";
import type { SearchPlacement } from "./colors";
import type { TextFieldKind } from "./kinds";
import type { SearchHandle } from "./searchHandle";

/** A picker joined to a field's start: what it shows ("🇲🇾 +60"), what a screen reader says, and its press. */
export type FieldPicker = {
  label: string;
  accessibilityLabel: string;
  onPress: () => void;
};

/**
 * A text field is a row of a native form (`FormSection`): it has no layout of
 * its own, because the form places its rows.
 */
export type TextFieldProps = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  kind?: TextFieldKind;
  placeholder?: string;
  /** Fixed text before the value: a country's dialling code. */
  prefix?: string;
  /**
   * A picker at the field's start that says what the value is in, joined to
   * it: a phone number's country, its flag and dialling code with the
   * picker's mark (AD0-42). A press opens the picker.
   */
  leadingPicker?: FieldPicker;
  /** A button at the field's end: "Add". With an `icon` it is drawn as the glyph, named by its label. */
  trailingAction?: Action;
  /** A line under the field that helps. */
  supporting?: string;
  /** What is wrong with the value; it replaces `supporting` and marks the field. */
  error?: string;
  disabled?: boolean;
  /** The most characters it takes. */
  maxLength?: number;
  /** The return key finishes the field; without it the key closes the keyboard. */
  onSubmit?: () => void;
};

export type SearchFieldProps = {
  value: string;
  onChange: (query: string) => void;
  placeholder: string;
  /**
   * Where it sits: under a large title (`header`), at the top of a sheet
   * (`inSheet`), or above a picker's list (`inPicker`). On iOS `header` is the
   * navigation bar's own search, which the screen's header draws; everywhere
   * else, and on Android always, the field is drawn where it is placed (the
   * screen template puts the header's under the title, §0 R-6).
   */
  placement: SearchPlacement;
  /** The person searched from the keyboard. */
  onSubmit?: () => void;
  /** The person left search: Cancel on iOS, the back arrow in the field on Android. */
  onCancel?: () => void;
  /** Search started or ended: the title and pills give way to results while it is active. */
  onActiveChange?: (active: boolean) => void;
  /** The screen's way to start search or take the keyboard away from outside the field (`useSearchHandle`). */
  handle?: SearchHandle;
  layout?: Layout;
};
