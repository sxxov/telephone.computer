import { requireNativeView, requireOptionalNativeModule } from "expo";
import type { ComponentType } from "react";
import type { SegmentedControlViewProps } from "./types";

/**
 * The system segmented control with titles that grow with the text size
 * (UL-38), from the app's own Expo module (iOS only). The native view is
 * looked up on first use, so Android never asks for it.
 */
const views = new Map<string, ComponentType<r<SegmentedControlViewProps>>>();

export function SegmentedControlView(props: r<SegmentedControlViewProps>) {
  const View =
    views.get("SegmentedControl") ??
    requireNativeView<r<SegmentedControlViewProps>>("SegmentedControl");
  views.set("SegmentedControl", View);
  return <View {...props} />;
}

/**
 * Whether this build has the module's native view: false on a dev client built
 * before the module was added, where asking for the view would crash the
 * screen that draws it. A caller draws SwiftUI's picker instead. The lookup
 * does not throw.
 */
export function segmentedControlAvailable(): boolean {
  return requireOptionalNativeModule("SegmentedControl") !== null;
}

/**
 * Whether this build's view draws the titles as the system does: the chosen
 * one in `fontWeight` and every other regular, at the size it is given
 * (AD2-3). A dev client built before that draws every title in `fontWeight`,
 * where the caller keeps to what it asked of that one. The lookup does not
 * throw.
 */
export function segmentedControlSystemWeights(): boolean {
  const native = requireOptionalNativeModule("SegmentedControl") as {
    systemWeights?: boolean;
  } | null;
  return native?.systemWeights === true;
}
