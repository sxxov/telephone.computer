import { Avatar } from "../../../ui/components/Avatar";
import { useMediaImage } from "../../media/api";
import type { ChatListRow } from "../merge";
import { avatarProps } from "./ChatRow";

/** A chat's avatar in the list: its photo, read from the source once the list is still. */
export function RowAvatar(props: r<{ row: ChatListRow }>) {
  const image = useMediaImage(
    props.row.account.connection,
    props.row.summary.avatar,
  );
  return <Avatar {...avatarProps(props.row)} image={image} />;
}
