import { memo } from "react";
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
function ChatItemRow(props: r<ChatItemProps>) {
  const avatar = useChatAvatar(props.row);
  return (
    <ChatRow
      {...chatRowData(props.row, props.now)}
      avatar={avatar}
      onPress={() => props.onOpen(props.row)}
    />
  );
}

/**
 * Drawn again only when its chat, the minute or its press changes: a Chats render that changed none of them leaves
 * every row as it is (the screen drew 5 to 6 times after a tap, each time drawing every row new).
 */
export const ChatItem = memo(ChatItemRow);
