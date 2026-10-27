import { requireNativeView, requireOptionalNativeModule } from "expo";
import type { ComponentType } from "react";
import type { ColorValue, StyleProp, ViewStyle } from "react-native";

/** What the observer takes: the fill the search field keeps. */
type SearchBarFillProps = {
  /** The colour of the navigation bar's search field, in both appearances. */
  fill: ColorValue;
  style?: StyleProp<ViewStyle>;
  pointerEvents?: "none";
};

/**
 * An observer of the screen's navigation bar search field (UL-45, iOS only),
 * from the app's own Expo module: it draws nothing. The system draws its own
 * glass over the field when search starts and when a scrolled page pins it
 * under the bar, over whatever fill the app gave it; the observer watches the
 * screen's search controller and gives the field the app's fill each time the
 * system changes it, from the controller's and the field's own changes, never
 * from a timer. The native view is looked up on first use, so Android never
 * asks for it.
 */
const views = new Map<string, ComponentType<r<SearchBarFillProps>>>();

export function SearchBarFillView(props: r<SearchBarFillProps>) {
  const View =
    views.get("SearchBarFill") ??
    requireNativeView<r<SearchBarFillProps>>("SearchBarFill");
  views.set("SearchBarFill", View);
  return <View {...props} />;
}

/**
 * Whether this build has the module's native view: false on a dev client built
 * before the module was added, where asking for the view would crash the
 * screen that draws it. The bar keeps the fill it was given once, as before.
 * The lookup does not throw.
 */
export function searchBarFillAvailable(): boolean {
  return requireOptionalNativeModule("SearchBarFill") !== null;
}
