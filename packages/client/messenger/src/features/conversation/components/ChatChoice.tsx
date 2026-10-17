import { Avatar } from "../../../ui/components/Avatar";
import { ListRow } from "../../../ui/components/ListRow";
import type { ChatListRow } from "../../chats/merge";
import { chatTitle } from "../forward-search";

/** One chat the message can go to: its avatar and name, a row of the list with its own press feedback. */
export function ChatChoice(
  props: r<{ row: ChatListRow; disabled: boolean; onPick: () => void }>,
) {
  const { summary } = props.row;
  const title = chatTitle(props.row);
  return (
    <ListRow
      title={title}
      prominent
      leading={
        <Avatar
          name={title}
          seed={summary.chatKey}
          size={40}
          network={summary.network}
        />
      }
      disabled={props.disabled}
      accessibilityLabel={`Forward to ${title}`}
      onPress={props.onPick}
    />
  );
}
