import type { ReactNode } from "react";
import type { MenuItem } from "../primitives/vocabulary";

export type ContextMenuProps = {
  items: readonly MenuItem[];
  onSelect: (key: string) => void;
  /** What is long-pressed, and the preview iOS lifts. */
  children: ReactNode;
  /**
   * Android has no context menu for a message: a long press starts selection
   * mode, whose SelectionBar offers the same actions (C137). iOS shows the
   * menu instead, so this is Android's alone.
   */
  android?: { onLongPress: () => void };
};

/**
 * A message's long-press menu on iOS; selection mode on Android. Stub: the
 * content alone; UL-14 draws the system context menu (with UL-07b's answer
 * on its shadow) and starts selection mode on Android.
 */
export function ContextMenu(props: r<ContextMenuProps>) {
  return <>{props.children}</>;
}
