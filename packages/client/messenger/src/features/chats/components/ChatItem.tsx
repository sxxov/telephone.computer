import { ChatRow } from "../../../ui";
import { useMediaImage } from "../../media/api";
import type { ChatListRow } from "../merge";
import { chatRowData } from "../row";

export type ChatItemProps = {
  row: ChatListRow;
  now: number;
  onOpen: (row: r<ChatListRow>) => void;
};

/**
 * One chat of the list: the kit's chat row with the chat's photo, read from
 * its source once the list is still (a photo that fails to draw is read once
 * more), and the press that opens the chat.
 */
export function ChatItem(props: r<ChatItemProps>) {
  const image = useMediaImage(
    props.row.account.connection,
    props.row.summary.avatar,
  );
  const data = chatRowData(props.row, props.now);
  return (
    <ChatRow
      {...data}
      avatar={{
        ...data.avatar,
        ...(image.uri === null ? {} : { photo: image.uri }),
        onPhotoError: image.onError,
      }}
      onPress={() => props.onOpen(props.row)}
    />
  );
}
