import { useWindowDimensions } from "react-native";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";
import { bubbleBudget } from "./budget";

/**
 * The width a bubble is given where the system's context menu hosts it (iOS):
 * points from the window, after the avatar column when `indented`. Nothing on
 * Android, where the row's share stands. It follows the window, so a rotation
 * draws it again. `group` asks for the width of the inline group that bubble
 * tops instead: the group is 78% of the row with the avatar column inside it
 * (the room beside the avatar is the group's own), so the bubble at its top
 * takes the same width and its time ends on the cards' edge.
 */
export function useBubbleWidth(
  indented: boolean,
  group = false,
): number | undefined {
  const theme = useTheme();
  const window = useWindowDimensions();
  if (theme.platform !== "ios") return undefined;
  return bubbleBudget({
    windowWidth: window.width,
    sidePadding: theme.spacing[4],
    avatarColumn: indented && !group ? CONVERSATION.row.avatarColumn : 0,
  });
}
