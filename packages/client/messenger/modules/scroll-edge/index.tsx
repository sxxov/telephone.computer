import { requireNativeView, requireOptionalNativeModule } from "expo";
import type { ComponentType, ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";

/** What the container takes: the controls that float over the page's bottom, and the place they sit. */
type ScrollEdgeProps = {
  /** "bottom" (the default): controls over the page's bottom. "top": a mark that makes the page's top edge effect soft; it holds nothing. */
  edge?: "bottom" | "top";
  style?: StyleProp<ViewStyle>;
  pointerEvents?: "none";
  children?: ReactNode;
};

/**
 * A container for the controls that float over the bottom of a page (UL-38),
 * from the app's own Expo module (iOS only): the page's scroll view fades its
 * content under them, as under the system's own bars; with `edge="top"`, a mark
 * at the top of the page that makes the effect under the bar soft. The native view is
 * looked up on first use, so Android never asks for it.
 */
const views = new Map<string, ComponentType<r<ScrollEdgeProps>>>();

export function ScrollEdgeView(props: r<ScrollEdgeProps>) {
  const View =
    views.get("ScrollEdge") ??
    requireNativeView<r<ScrollEdgeProps>>("ScrollEdge");
  views.set("ScrollEdge", View);
  return <View {...props} />;
}

/**
 * Whether this build has the module's native view: false on a dev client built
 * before the module was added, where asking for the view would crash the
 * screen that draws it. A caller draws its controls without the container.
 * The lookup does not throw.
 */
export function scrollEdgeAvailable(): boolean {
  return requireOptionalNativeModule("ScrollEdge") !== null;
}
