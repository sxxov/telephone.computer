import { Avatar } from "../../../ui/components/Avatar";
import { PlainRow } from "../../../ui/components/PlainRow";
import type { ChatListRow } from "../../chats/merge";
import { chatTitle } from "../forward-search";

/** One chat the message can go to: its avatar and name, a row of the plain list with its own press feedback and, on iOS, its divider. */
export function ChatChoice(
  props: r<{ row: ChatListRow; disabled: boolean; onPick: () => void }>,
) {
  const { summary } = props.row;
  const title = chatTitle(props.row);
  return (
    <PlainRow
      title={title}
      prominent
      divider="app"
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
