import { Avatar } from "../../../ui/components/Avatar";
import { useTheme } from "../../../ui/theme/useTheme";
import { useMediaImage } from "../../media/api";
import type { ChatListRow } from "../merge";
import { avatarProps } from "./ChatRow";

/** A chat's avatar in the list: its photo, read from the source once the list is still, in the chat's shape on Android. */
export function RowAvatar(props: r<{ row: ChatListRow }>) {
  const image = useMediaImage(
    props.row.account.connection,
    props.row.summary.avatar,
  );
  const { platform } = useTheme();
  // Android: the chats sit in the lighter container (DR-16), so the badge's ring is its colour.
  return (
    <Avatar
      {...avatarProps(props.row, platform)}
      {...(platform === "android" ? { ring: "cardGrouped" as const } : {})}
      image={image}
    />
  );
}
