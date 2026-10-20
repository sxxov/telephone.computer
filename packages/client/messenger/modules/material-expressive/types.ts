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

/** One tab: its key, its label, the unread count as drawn ("" for none) and what TalkBack says. */
export type NativeTab = {
  key: string;
  label: string;
  badge: string;
  description: string;
};

export type TabRowProps = {
  tabs: readonly NativeTab[];
  selectedKey: string;
  containerColor: ColorValue;
  selectedColor: ColorValue;
  unselectedColor: ColorValue;
  dividerColor: ColorValue;
  badgeColor: ColorValue;
  badgeContentColor: ColorValue;
  /** The room before the first tab, in dp. */
  edgePadding: number;
  onTabChosen: (event: r<KeyEvent>) => void;
  /** Drawn after the last tab, scrolling with the tabs: the New Space button. */
  children?: ReactNode;
};

/** One menu item. */
export type NativeMenuItem = {
  key: string;
  label: string;
  icon?: NativeIcon;
  /** Left out for an action; true or false for a choice, drawn checked or not. */
  checked?: boolean;
  /** Drawn in the menu's `destructiveColor`. */
  destructive?: boolean;
  /** Neighbouring items with the same group share one group of the menu, set apart from the next by a gap. */
  group?: string;
};

export type MenuButtonProps = {
  items: readonly NativeMenuItem[];
  /** What TalkBack says for the button. */
  description: string;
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
  onButtonPress: () => void;
};

export type SearchFieldViewProps = {
  /** The text; a change from the app (clearing it) replaces what was typed. */
  value: string;
  placeholder: string;
  searchIcon: NativeIcon;
  clearIcon: NativeIcon;
  /** What TalkBack says for the clear button. */
  clearDescription: string;
  containerColor?: ColorValue;
  contentColor?: ColorValue;
  placeholderColor?: ColorValue;
  iconColor?: ColorValue;
  onQueryChange: (event: r<QueryEvent>) => void;
  onQuerySubmit?: (event: r<QueryEvent>) => void;
};
