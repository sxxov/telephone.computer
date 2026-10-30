import { requireNativeView, requireOptionalNativeModule } from "expo";
import type { ComponentType, ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";

/** What the container takes: the controls that float over the page's bottom, and the place they sit. */
type ScrollEdgeProps = {
  /** "bottom" (the default): controls over the page's bottom. "top": a mark that makes the page's top edge effect soft; it holds nothing. */
  edge?: "bottom" | "top";
  /** How the page's scroll view takes the safe area into its content: left as the page set it by default. */
  insets?: "keep" | "automatic" | "scrollableAxes" | "always";
  /** The style of the bottom edge effect: soft by default. */
  effect?: "soft" | "hard" | "automatic";
  /**
   * The page's scroll view is an inverted list (the conversation's): its UIKit edges are the screen's the other way round, so the top mark
   * shapes its bottom edge effect, the controls' container its top edge effect, and the page rests under the bar at the end of its content.
   */
  flipped?: boolean;
  style?: StyleProp<ViewStyle>;
  pointerEvents?: "none";
  children?: ReactNode;
};

/** What the soft edge drawn by the page takes (`BarBlurView`). */
type BarBlurProps = {
  /** The screen edge it belongs to: "top" under the bar, "bottom" under the composer. */
  from: "top" | "bottom";
  /** How far from that edge it is near-opaque: the status bar's height, or the home indicator's. */
  solid: number;
  /** The length it fades to clear over, at the far end from that edge; before it the blur stays, dimmed. */
  ramp: number;
  /** The page's tone, which the dimming is made of. */
  tone: string;
  style?: StyleProp<ViewStyle>;
  pointerEvents?: "none";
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
 * The soft edge of the conversation's inverted list, drawn with public API where the system draws none (C147, W4-EDGE-2): a blur of
 * the system's material under the bar, masked by a gradient, near-opaque only under the status bar and clear a little below the
 * controls. The native view is looked up on first use, like `ScrollEdgeView`.
 */
const blurViews = new Map<string, ComponentType<r<BarBlurProps>>>();

export function BarBlurView(props: r<BarBlurProps>) {
  const View =
    blurViews.get("BarBlur") ??
    requireNativeView<r<BarBlurProps>>("ScrollEdge", "BarBlurView");
  blurViews.set("BarBlur", View);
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
