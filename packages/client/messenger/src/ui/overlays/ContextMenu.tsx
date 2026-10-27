import type { ReactElement, ReactNode } from "react";
import { Pressable } from "react-native";
import { contextPreviewAvailable } from "../../../modules/context-preview";
import type { CornerRadii } from "../theme/radius";
import { useTheme } from "../theme/useTheme";
import { PreviewContextMenu } from "./native/ContextMenuPreview";
import { SystemContextMenu } from "./native/ContextMenuSystem";
import { offersNothing } from "./native/contextMenuSpec";
import type { ContextOffer } from "./native/contextMenuTypes";

export type ContextMenuProps = ContextOffer & {
  /**
   * What is pressed: the measured size of the content on iOS holds for this id
   * only, so a list that reuses a row for another message measures it afresh.
   */
  id: string;
  /**
   * The content as the menu lifts it, where it differs from the content in
   * the list (a bubble without its animated sparkle). The system menu the
   * module is missing from draws it; the module lifts the content itself.
   */
  preview?: ReactElement;
  /**
   * The four corners of the content as the menu lifts it (a bubble's own, its
   * tail corner tighter than the rest); the module's preview is clipped to
   * them. Left out, the content is rounded as a bubble's outer corner.
   */
  corners?: CornerRadii;
  /**
   * The `nativeID` of a view that belongs to the content but sits outside it (a
   * message's reactions, under its bubble). iOS lifts it with the content and
   * hides it with it, and opens the menu under it.
   */
  attached?: string;
  /** The `nativeID` of the view the menu stays above (a screen's composer dock): iOS moves the lifted content up to clear it. */
  clearOf?: string;
  /** What is long-pressed, and what iOS lifts. */
  children: ReactNode;
  /**
   * Android has no context menu for a message: a long press starts selection
   * mode, whose SelectionBar offers the same actions (C137). iOS shows the
   * menu instead, so this is Android's alone. `accessibilityLabel` is what
   * TalkBack says for the content it long-presses (the message).
   */
  android?: { onLongPress: () => void; accessibilityLabel: string };
};

/** iOS: the shadowless module where the build has it, the system's own menu where it does not. */
function IosContextMenu(props: r<ContextMenuProps>) {
  if (offersNothing(props)) return <>{props.children}</>;
  return contextPreviewAvailable() ? (
    <PreviewContextMenu {...props} />
  ) : (
    <SystemContextMenu {...props} />
  );
}

/**
 * A message's long-press menu (C132, C137): an `items` list of actions
 * (neighbours with one `group` are set apart), the `reactions` palette above
 * them with the person's own picked and its Remove item, and `sections` of
 * items under their title after the actions (a message's memories, each with
 * a second line). One `onSelect(key)` answers every item and section item, so
 * their keys are one set; the palette answers through `reactions`. With
 * nothing to offer the content is drawn alone.
 *
 * iOS: where the build has the app's module (`modules/context-preview`, R3-25,
 * UL-38, UL-49, UL-52) the page behind is dimmed as the system dims it (no
 * blur) and a still copy of the content is lifted without the system's shadow,
 * in its own corners, with the content hidden under it; the reactions are
 * their own capsule directly above it and the menu, drawn in the system menu's
 * measures, directly below it, inside the safe area (see `PreviewContextMenu`,
 * AD2-12). Without the module the system's SwiftUI
 * context menu draws them all, shadow included (`SystemContextMenu`).
 * Android: no menu; a long press runs `android.onLongPress`, which starts the
 * feature's selection mode, whose reactions are a capsule above the selected
 * message too.
 */
export function ContextMenu(props: r<ContextMenuProps>) {
  const theme = useTheme();
  if (theme.platform === "ios") return <IosContextMenu {...props} />;
  const { android } = props;
  if (android === undefined) return <>{props.children}</>;
  return (
    <Pressable
      onLongPress={android.onLongPress}
      accessibilityRole="button"
      accessibilityLabel={android.accessibilityLabel}
      // TalkBack's long press (a double tap held) runs it too.
      accessibilityActions={[{ name: "longpress" }]}
      onAccessibilityAction={android.onLongPress}
    >
      {props.children}
    </Pressable>
  );
}
