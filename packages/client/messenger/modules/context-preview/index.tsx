import { requireNativeView, requireOptionalNativeModule } from "expo";
import type { ComponentType } from "react";
import type { ContextPreviewProps } from "./types";

export type { ContextPreviewProps } from "./types";

/**
 * The system's long-press menu over its first child, which is lifted as a
 * still copy with no shadow and no background, in its own four corners, while
 * the child itself stays hidden (UL-07b, UL-38), from the app's own Expo
 * module (iOS only). The native view is looked up on first use, so Android
 * never asks for it.
 */
const views = new Map<string, ComponentType<r<ContextPreviewProps>>>();

export function ContextPreviewView(props: r<ContextPreviewProps>) {
  const View =
    views.get("ContextPreview") ??
    requireNativeView<r<ContextPreviewProps>>("ContextPreview");
  views.set("ContextPreview", View);
  return <View {...props} />;
}

/** What the module gives a screen besides its view. */
type ContextPreviewModule = {
  holdsMessage(): boolean;
  fadeDim(): void;
  holdMessage(bottom: number): void;
  releaseMessage(now: boolean): void;
};

/**
 * The reply sheet has a place for the message its menu's Reply was chosen on: its bottom edge `bottom` over the screen's bottom. The menu
 * keeps the message lifted, bright, over the page's dim, and springs it there (W4-SHEET-3). Nothing where there is no menu or no module.
 */
export function holdMenuMessage(bottom: number): void {
  requireOptionalNativeModule<ContextPreviewModule>(
    "ContextPreview",
  )?.holdMessage(bottom);
}

/** Whether a menu is keeping its message lifted for a reply sheet: the row it came from is then hidden under the copy. */
export function holdsMenuMessage(): boolean {
  return (
    requireOptionalNativeModule<ContextPreviewModule>(
      "ContextPreview",
    )?.holdsMessage() ?? false
  );
}

/** The page's own dim is on screen: the menu's, kept up since Reply, leaves over the same time. Nothing where there is no menu or no module. */
export function fadeMenuDim(): void {
  requireOptionalNativeModule<ContextPreviewModule>(
    "ContextPreview",
  )?.fadeDim();
}

/** The reply sheet went: the message goes back to its row; with `now`, the screen is going and the copy is gone at once. */
export function releaseMenuMessage(now = false): void {
  requireOptionalNativeModule<ContextPreviewModule>(
    "ContextPreview",
  )?.releaseMessage(now);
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
