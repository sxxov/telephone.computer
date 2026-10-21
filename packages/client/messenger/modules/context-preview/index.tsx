import { requireNativeView, requireOptionalNativeModule } from "expo";
import type { ComponentType } from "react";
import type { ContextPreviewProps } from "./types";

export type { ContextAction, ContextPreviewProps } from "./types";

/**
 * The system's long-press menu over its first child, lifted with no shadow
 * and no background (UL-07b), from the app's own Expo module (iOS only). The
 * native view is looked up on first use, so Android never asks for it.
 */
const views = new Map<string, ComponentType<r<ContextPreviewProps>>>();

export function ContextPreviewView(props: r<ContextPreviewProps>) {
  const View =
    views.get("ContextPreview") ??
    requireNativeView<r<ContextPreviewProps>>("ContextPreview");
  views.set("ContextPreview", View);
  return <View {...props} />;
}

/**
 * Whether this build has the module's native view: false on a dev client built
 * before the module's Swift was added, where asking for the view would crash
 * the screen that draws it. A caller draws the system menu itself instead.
 * The lookup does not throw.
 */
export function contextPreviewAvailable(): boolean {
  return requireOptionalNativeModule("ContextPreview") !== null;
}
