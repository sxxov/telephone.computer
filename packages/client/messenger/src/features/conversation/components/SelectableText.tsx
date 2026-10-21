import { Box } from "../../../ui";
import { messageParts } from "../message-links";
import { openMessageLink } from "../open-link";
import { MessageText } from "./MessageText";

/**
 * One message's words as the system's selectable text (the menu's Select): a
 * long press selects, and the system's own handles and menu copy or share the
 * selection. Links in the text stay tappable. `sentAt` is when the message was
 * sent, as `messageParts` takes it. It sits in the page's margins; the page
 * scrolls it.
 */
export function SelectableText(props: r<{ text: string; sentAt: number }>) {
  return (
    <Box padding={{ horizontal: "screenMargin", vertical: "item" }}>
      <MessageText
        parts={messageParts(props.text, props.sentAt)}
        tone="default"
        onOpen={(target) => void openMessageLink(target)}
        selectable
      />
    </Box>
  );
}
