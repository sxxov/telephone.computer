import type { ReactNode } from "react";
import { View } from "react-native";
import { ContextPreviewView } from "../../../../modules/context-preview";
import { corners, type CornerRadii } from "../../theme/radius";
import { useTheme } from "../../theme/useTheme";
import { chooseAction, previewActions } from "./contextMenuSpec";
import type { ContextOffer } from "./contextMenuTypes";

/**
 * iOS: the app's own module (`modules/context-preview`, UL-07b, UL-38, UL-49)
 * opens the message's menu on a long press: the page behind is dimmed as the
 * system dims it, a still copy of the content's first child is lifted with no
 * shadow and no background (§0 R-9, R3-25) while the content itself is hidden
 * so it is not drawn twice (AD0-20), the reactions are a glass capsule
 * directly above it and the menu, in the system menu's measures, directly
 * below it, both inside the safe area (AD2-12). The copy is clipped to the content's own four corners, a bubble's
 * tail corner included. The module takes a list of actions (title, SF Symbol
 * or emoji, destructive, disabled, checked, a second line, and a group): an
 * action with an emoji is a reaction of the capsule, the picked one marked;
 * the groups and the sections of the rest are inline sections under their
 * titles. The content is its own preview, so `preview` is not read. The view
 * named `attached` (a message's reactions, which sit under its bubble and are
 * part of the message) is lifted with the content and hidden with it, the menu
 * opening under it (AD5-9); the view named `clearOf` (the composer's dock) is
 * where the lifted group stops: it moves up to keep the menu above it (AD5-11).
 */
export function PreviewContextMenu(
  props: r<
    ContextOffer & {
      children: ReactNode;
      corners?: CornerRadii;
      attached?: string;
      clearOf?: string;
    }
  >,
) {
  const theme = useTheme();
  return (
    <ContextPreviewView
      actions={previewActions(props)}
      // The lifted copy keeps the content's own corners (635d7d97): a bubble passes its four, a content that says nothing is rounded as a bubble's outer corner.
      cornerRadii={props.corners ?? corners(theme.radius.bubble)}
      {...(props.attached === undefined ? {} : { attachedId: props.attached })}
      {...(props.clearOf === undefined ? {} : { clearOfId: props.clearOf })}
      onActionChosen={(event) => chooseAction(props, event.nativeEvent.key)}
    >
      {/* The module lifts its first child: one view around the content. */}
      <View collapsable={false}>{props.children}</View>
    </ContextPreviewView>
  );
}
