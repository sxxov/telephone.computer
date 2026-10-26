import { useWindowDimensions } from "react-native";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";
import { bubbleBudget } from "./budget";

/** Where an incoming bubble starts in a group: after the avatar column and its gap. */
const AVATAR_COLUMN = CONVERSATION.row.avatar + CONVERSATION.row.avatarGap;

/**
 * The width a bubble is given where the system's context menu hosts it (iOS):
 * points from the window, after the avatar column when `indented`. Nothing on
 * Android, where the row's share stands. It follows the window, so a rotation
 * draws it again.
 */
export function useBubbleWidth(indented: boolean): number | undefined {
  const theme = useTheme();
  const window = useWindowDimensions();
  if (theme.platform !== "ios") return undefined;
  return bubbleBudget({
    windowWidth: window.width,
    sidePadding: theme.spacing[4],
    avatarColumn: indented ? AVATAR_COLUMN : 0,
  });
}
