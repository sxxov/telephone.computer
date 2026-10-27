import { requireNativeView } from "expo";
import type { ComponentType } from "react";
import type {
  ButtonViewProps,
  ChipViewProps,
  ConnectedButtonGroupViewProps,
  IconButtonViewProps,
  InfoPopoverViewProps,
  MenuButtonProps,
  SearchFieldViewProps,
} from "./types";

export type {
  ButtonViewProps,
  ChipViewProps,
  ConnectedButtonGroupViewProps,
  ExpressiveSize,
  IconButtonViewProps,
  InfoPopoverViewProps,
  MenuButtonProps,
  NativeMenuItem,
  SearchFieldViewProps,
} from "./types";

/**
 * Material 3 Expressive components that `@expo/ui` 57 does not expose (DR-16,
 * UL-07, UL-07b), from the app's own Expo module (Android only). Each draws inside `@expo/ui`'s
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

/**
 * A Material filter chip in the full (pill) shape with no outline: the quiet
 * fill of an unchosen filter, the accent of the chosen one (§0 R-7).
 */
export function ChipView(props: r<ChipViewProps>) {
  const View = nativeView<r<ChipViewProps>>("ChipView");
  return <View {...props} />;
}

/** A Material 3 Expressive icon button at a token size, in a 48 dp touch target. */
export function IconButtonView(props: r<IconButtonViewProps>) {
  const View = nativeView<r<IconButtonViewProps>>("IconButtonView");
  return <View {...props} />;
}

/**
 * Material 3 Expressive's connected button group of toggle buttons, as the
 * billing period toggle draws it: full outer ends in every state, the chosen
 * button full all round.
 */
export function ConnectedButtonGroupView(
  props: r<ConnectedButtonGroupViewProps>,
) {
  const View = nativeView<r<ConnectedButtonGroupViewProps>>(
    "SegmentedControlView",
  );
  return <View {...props} />;
}

/**
 * Material 3's search field at 48 dp (Material's search bar is 56): pill shape,
 * search icon (a button when it has a `leadingDescription`), clear button, and
 * a `focusRequest` counter that puts the cursor in it.
 */
export function SearchFieldView(props: r<SearchFieldViewProps>) {
  const View = nativeView<r<SearchFieldViewProps>>("SearchFieldView");
  return <View {...props} />;
}

/**
 * The (i) beside a status mark with Material's rich tooltip, which opens below
 * the (i) when there is no room above it in the page (UL-45, AD1-20).
 */
export function InfoPopoverView(props: r<InfoPopoverViewProps>) {
  const View = nativeView<r<InfoPopoverViewProps>>("InfoPopoverView");
  return <View {...props} />;
}
