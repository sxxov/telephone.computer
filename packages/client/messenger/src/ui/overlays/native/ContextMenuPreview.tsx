import type { ReactNode } from "react";
import { View } from "react-native";
import { ContextPreviewView } from "../../../../modules/context-preview";
import { corners, type CornerRadii } from "../../theme/radius";
import { useTheme } from "../../theme/useTheme";
import { chooseAction, previewActions } from "./contextMenuSpec";
import type { ContextOffer } from "./contextMenuTypes";

/**
 * iOS: the app's own module (`modules/context-preview`, UL-07b, UL-38) lifts a
 * still copy of the content's first child as the preview, with no shadow and
 * no background (§0 R-9, R3-25), under the system's menu, blur, dim and
 * haptic, while the content itself is hidden so it is not drawn twice
 * (AD0-20). The copy is clipped to the content's own four corners, a bubble's
 * tail corner included. The module takes a list of actions (title, SF Symbol
 * or emoji, destructive, disabled, checked, a second line, and a group): the
 * groups and the sections are inline sections under their titles, and the
 * reactions are a palette of emoji (AD0-21), the picked one marked. The
 * content is its own preview, so `preview` is not read.
 */
export function PreviewContextMenu(
  props: r<ContextOffer & { children: ReactNode; corners?: CornerRadii }>,
) {
  const theme = useTheme();
  return (
    <ContextPreviewView
      actions={previewActions(props)}
      // The lifted copy keeps the content's own corners (635d7d97): a bubble passes its four, a content that says nothing is rounded as a bubble's outer corner.
      cornerRadii={props.corners ?? corners(theme.radius.bubble)}
      onActionChosen={(event) => chooseAction(props, event.nativeEvent.key)}
    >
      {/* The module lifts its first child: one view around the content. */}
      <View collapsable={false}>{props.children}</View>
    </ContextPreviewView>
  );
}
