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
 * one flat list of actions (title, SF Symbol, destructive), so the reactions
 * are actions of their own (the picked one carries a checkmark; the palette,
 * the section titles and a second line per item wait for the module's next
 * native build), a section's items follow the actions with the second line
 * after the first, and a disabled item's choice is ignored. The content is its
 * own preview, so `preview` is not read.
 */
export function PreviewContextMenu(
  props: r<ContextOffer & { children: ReactNode }>,
) {
  const theme = useTheme();
  return (
    <ContextPreviewView
      actions={previewActions(props)}
      // The lifted preview keeps the bubble's own corners.
      cornerRadius={theme.radius.bubble}
      onActionChosen={(event) => chooseAction(props, event.nativeEvent.key)}
    >
      {/* The module lifts its first child: one view around the content. */}
      <View collapsable={false}>{props.children}</View>
    </ContextPreviewView>
  );
}
