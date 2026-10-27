import { ChatRow } from "../../../ui";
import { useChatAvatar } from "../avatar";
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
  const avatar = useChatAvatar(props.row);
  return (
    <ChatRow
      {...chatRowData(props.row, props.now)}
      avatar={avatar}
      onPress={() => props.onOpen(props.row)}
    />
  );
}
