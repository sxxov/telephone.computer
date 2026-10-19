import { requireNativeView } from "expo";
import type { ComponentType, ReactNode } from "react";
import type { ColorValue, NativeSyntheticEvent } from "react-native";

/**
 * Material 3 Expressive components that `@expo/ui` 57 does not expose (DR-16),
 * from the app's own Expo module (Android only). Each draws inside `@expo/ui`'s
 * Compose host (`NativeHost`), which gives it the theme and the monochrome
 * scheme; the native views are looked up on first use, so iOS never asks for
 * them.
 */

/** The key of the tab or menu item that was chosen. */
type KeyEvent = NativeSyntheticEvent<{ key: string }>;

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

export type MenuButtonProps = {
  items: readonly { key: string; label: string }[];
  /** What TalkBack says for the button. */
  description: string;
  containerColor: ColorValue;
  contentColor: ColorValue;
  onItemChosen: (event: r<KeyEvent>) => void;
  /** The button's icon. */
  children: ReactNode;
};

const views = new Map<string, ComponentType<never>>();

function nativeView<P>(name: string): ComponentType<P> {
  const found = views.get(name);
  if (found !== undefined) return found as ComponentType<P>;
  const view = requireNativeView<P>("MaterialExpressive", name);
  views.set(name, view as ComponentType<never>);
  return view;
}

/** Material 3's primary scrollable tab row with badges (`PrimaryScrollableTabRow`). */
export function TabRowView(props: r<TabRowProps>) {
  const View = nativeView<r<TabRowProps>>("TabRowView");
  return <View {...props} />;
}

/** An icon button that drops M3 Expressive's menu (`DropdownMenuPopup` with `DropdownMenuGroup`). */
export function MenuButtonView(props: r<MenuButtonProps>) {
  const View = nativeView<r<MenuButtonProps>>("MenuButtonView");
  return <View {...props} />;
}
