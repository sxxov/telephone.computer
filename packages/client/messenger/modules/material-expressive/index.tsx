import { requireNativeView } from "expo";
import type { ComponentType } from "react";
import type {
  ButtonViewProps,
  IconButtonViewProps,
  MenuButtonProps,
  SearchFieldViewProps,
  TabRowProps,
} from "./types";

export type {
  ButtonViewProps,
  ExpressiveSize,
  IconButtonViewProps,
  MenuButtonProps,
  NativeMenuItem,
  NativeTab,
  SearchFieldViewProps,
  TabRowProps,
} from "./types";

/**
 * Material 3 Expressive components that `@expo/ui` 57 does not expose (DR-16,
 * UL-07), from the app's own Expo module (Android only). Each draws inside `@expo/ui`'s
 * Compose host (`NativeHost`), which gives it the theme and the monochrome
 * scheme; the native views are looked up on first use, so iOS never asks for
 * them.
 */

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

/**
 * A Material 3 Expressive button at a token size (XS 32, S 40, M 56 dp), with
 * the size's padding, label style, icon size and pressed-shape morph.
 */
export function ButtonView(props: r<ButtonViewProps>) {
  const View = nativeView<r<ButtonViewProps>>("ButtonView");
  return <View {...props} />;
}

/** A Material 3 Expressive icon button at a token size, in a 48 dp touch target. */
export function IconButtonView(props: r<IconButtonViewProps>) {
  const View = nativeView<r<IconButtonViewProps>>("IconButtonView");
  return <View {...props} />;
}

/** Material 3's search field at 48 dp (Material's search bar is 56): pill shape, search icon, clear button. */
export function SearchFieldView(props: r<SearchFieldViewProps>) {
  const View = nativeView<r<SearchFieldViewProps>>("SearchFieldView");
  return <View {...props} />;
}
