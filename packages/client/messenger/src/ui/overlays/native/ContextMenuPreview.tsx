import type { ReactNode } from "react";
import { View } from "react-native";
import { ContextPreviewView } from "../../../../modules/context-preview";
import { useTheme } from "../../theme/useTheme";
import { chooseAction, previewActions } from "./contextMenuSpec";
import type { ContextOffer } from "./contextMenuTypes";

/**
 * iOS: the app's own module (`modules/context-preview`, UL-07b) lifts the
 * content's first child as the preview, with no shadow and no background (§0
 * R-9, R3-25), under the system's menu, blur, dim and haptic. The module takes
 * a list of actions (title, SF Symbol, destructive, disabled, checked, a
 * second line, and a group): the groups and the sections are inline sections
 * under their titles. The reactions are actions of their own (the picked one
 * carries the system's checkmark); the palette waits for a native one. The
 * content is its own preview, so `preview` is not read.
 */
export function PreviewContextMenu(
  props: r<ContextOffer & { children: ReactNode }>,
) {
  const theme = useTheme();
  return (
    <ContextPreviewView
      actions={previewActions(props)}
      // The lifted preview keeps the bubble's own corners: the module clips it
      // to one radius, so the clip is the tightest corner a bubble has (its
      // tail), and the bubble's own rounder corners show inside it unchanged.
      // A clip at the outer radius rounded the tail off (635d7d97).
      cornerRadius={theme.radius.bubbleJoined}
      onActionChosen={(event) => chooseAction(props, event.nativeEvent.key)}
    >
      {/* The module lifts its first child: one view around the content. */}
      <View collapsable={false}>{props.children}</View>
    </ContextPreviewView>
  );
}
