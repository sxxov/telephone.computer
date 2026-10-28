import type { ReactNode } from "react";
import type { ColorValue } from "react-native";

// The props of the module's views, apart from their components so tests can
// type samples against them without JSX (tests/client/messenger/material-expressive).

/** The key of the tab or menu item that was chosen. */
type KeyEvent = { nativeEvent: { key: string } };

/** The search field's text. */
type QueryEvent = { nativeEvent: { query: string } };

/**
 * An icon as the module draws it: the file a Material Symbol was drawn to (the
 * `uri` of `expo-symbols`' `unstable_getMaterialSymbolSourceAsync`). The
 * control tints it, so the colour it was drawn in does not matter.
 */
type NativeIcon = string;

/** The Expressive sizes the module draws: 32, 40 and 56 dp containers. */
export type ExpressiveSize = "xsmall" | "small" | "medium";

/** Full corners, or the size's square corners; both morph while pressed. */
type ExpressiveShape = "round" | "square";

/** One menu item. */
export type NativeMenuItem = {
  key: string;
  label: string;
  icon?: NativeIcon;
  /** Left out for an action; true or false for a choice, drawn checked or not. */
  checked?: boolean;
  /** Drawn in the menu's `destructiveColor`. */
  destructive?: boolean;
  /** Neighbouring items with the same group are one run of the menu, set apart from the next by a divider in the one container. */
  group?: string;
  /** Drawn dimmed; the menu does not report a choice of it. */
  disabled?: boolean;
  /** Without an icon, keeps an icon's room, so the labels of a menu that picks one line up. */
  keepsRoom?: boolean;
};

export type MenuButtonProps = {
  items: readonly NativeMenuItem[];
  /** What TalkBack says for the button. */
  description: string;
  /** The trigger's words: a tonal button with these (and `triggerIcon`) in place of the icon button, whose icon is `children`. */
  label?: string;
  /** The leading icon of a labelled trigger. */
  triggerIcon?: NativeIcon;
  /** The menu's container. */
  containerColor: ColorValue;
  contentColor: ColorValue;
  /** The text and icon of a destructive item. */
  destructiveColor?: ColorValue;
  /** A checked item's container and content. */
  selectedContainerColor?: ColorValue;
  selectedContentColor?: ColorValue;
  /** The mark a checked item shows before its label; needed when an item has `checked`. */
  checkIcon?: NativeIcon;
  onItemChosen: (event: r<KeyEvent>) => void;
  /** The button's icon. */
  children: ReactNode;
};

/** The colours of a button or icon button; one left out keeps the variant's own. */
type ControlColors = {
  containerColor?: ColorValue;
  contentColor?: ColorValue;
  /** The fill and the words or glyph while disabled: the app's one disabled look, drawn by the control itself (AD0-112). */
  disabledContainerColor?: ColorValue;
  disabledContentColor?: ColorValue;
  /** The outline of an outlined variant. */
  borderColor?: ColorValue;
};

export type ButtonViewProps = ControlColors & {
  label: string;
  variant: "filled" | "tonal" | "outlined" | "text";
  size: ExpressiveSize;
  shape?: ExpressiveShape;
  /** The leading icon. */
  icon?: NativeIcon;
  disabled?: boolean;
  /** As wide as the room it is given (a bottom action), not as wide as its label. */
  fillWidth?: boolean;
  /** Its action runs: a spinner takes the place of the label and icon, and the button keeps its width and colours. */
  busy?: boolean;
  /** What TalkBack says where it differs from the label. */
  description?: string;
  onButtonPress: () => void;
};

export type IconButtonViewProps = ControlColors & {
  icon: NativeIcon;
  /** What TalkBack says for the button. */
  description: string;
  variant: "standard" | "filled" | "tonal" | "outlined";
  size: ExpressiveSize;
  /** The container's width for its height (Material's width options). */
  width?: "narrow" | "uniform" | "wide";
  shape?: ExpressiveShape;
  disabled?: boolean;
  /** Its action runs: a spinner takes the place of the icon, and the button keeps its fill and colours; `description` is still what TalkBack says. */
  busy?: boolean;
  onButtonPress: () => void;
};

/**
 * A Material filter chip as the pill bar draws it: the full (pill) shape and
 * no outline, an unchosen chip a quiet fill and the chosen one the accent.
 */
export type ChipViewProps = {
  label: string;
  /** A count after the label, in a slot of its own in the quieter `countColor`. */
  count?: string;
  /** The count has not arrived (C146): its slot is a bar of ink two digits wide in `countColor`, until `count` replaces it. */
  countPending?: boolean;
  /** The leading icon. */
  icon?: NativeIcon;
  selected: boolean;
  /** What TalkBack says where it differs from the label. */
  description?: string;
  /** The fill, and the words and icon, of an unchosen chip. */
  containerColor?: ColorValue;
  contentColor?: ColorValue;
  /** The fill, and the words and icon, of the chosen chip. */
  selectedContainerColor?: ColorValue;
  selectedContentColor?: ColorValue;
  /** The count's tone for the chip's state (the caller picks it, quieter than the words). */
  countColor?: ColorValue;
  onChipPress: () => void;
};

/** One choice of a connected button group. */
type NativeSegment = { key: string; label: string };

/**
 * Material 3 Expressive's connected button group of toggle buttons: the choices
 * share the width, the group's outer ends are full in every state, and the
 * chosen button is full all round (AD1-4).
 */
export type ConnectedButtonGroupViewProps = {
  segments: readonly NativeSegment[];
  /** The key of the chosen segment. */
  selected: string;
  /** What TalkBack says for the group. */
  description: string;
  /** The fill and words of an unchosen segment. */
  containerColor?: ColorValue;
  contentColor?: ColorValue;
  /** The fill and words of the chosen segment. */
  selectedContainerColor?: ColorValue;
  selectedContentColor?: ColorValue;
  onSegmentChosen: (event: r<KeyEvent>) => void;
};

export type SearchFieldViewProps = {
  /** The text; a change from the app (clearing it) replaces what was typed. */
  value: string;
  placeholder: string;
  searchIcon: NativeIcon;
  clearIcon: NativeIcon;
  /** What TalkBack says for the clear button. */
  clearDescription: string;
  /**
   * The app's request for the cursor, as a counter: each value above zero that
   * the field is drawn with or changes to puts the cursor in it, which brings
   * the keyboard. A counter, not a command, so a request made before the field
   * is drawn is not lost.
   */
  focusRequest?: number;
  /** What TalkBack says for the leading icon once it is a button (the back arrow of active search); left out, it is a plain icon. */
  leadingDescription?: string;
  containerColor?: ColorValue;
  contentColor?: ColorValue;
  placeholderColor?: ColorValue;
  iconColor?: ColorValue;
  onQueryChange: (event: r<QueryEvent>) => void;
  onQuerySubmit?: (event: r<QueryEvent>) => void;
  /** The leading icon was pressed; only drawn as a button with `leadingDescription`. */
  onLeadingPress?: () => void;
};

/**
 * The (i) beside a status mark and the rich tooltip it opens (UL-45, AD1-20):
 * Material's own `TooltipBox` and `RichTooltip`, placed above the (i) unless
 * the page's content area has no room for it there, then below.
 */
export type InfoPopoverViewProps = {
  /** The heading of the explanation. */
  title: string;
  /** The explanation. */
  body: string;
  /** What TalkBack says for the (i): "About sync status". */
  description: string;
  /** The (i), the file a Material Symbol was drawn to; the view tints it with `iconColor`. */
  icon: NativeIcon;
  /** The (i)'s glyph box, in dp. */
  iconSize: number;
  iconColor?: ColorValue;
  /** The popover's surface and its words. */
  containerColor?: ColorValue;
  titleColor?: ColorValue;
  contentColor?: ColorValue;
  /**
   * The room at the top of the window that is not the page's, in dp: the
   * status bar and the top app bar. The popover opens below the (i) when it
   * would reach into it.
   */
  clearTop: number;
};
