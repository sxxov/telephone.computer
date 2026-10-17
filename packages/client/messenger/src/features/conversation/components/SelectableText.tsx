import { ScrollView } from "react-native";
import { useTheme } from "../../../ui/theme/useTheme";
import { messageParts } from "../message-links";
import { openLink } from "../open-link";
import { MessageText } from "./MessageText";

/**
 * One message's words as the system's selectable text (the menu's Select): a
 * long press selects, and the system's own handles and menu copy or share the
 * selection. Links in the text stay tappable. `sentAt` is when the message was
 * sent, as `messageParts` takes it.
 */
export function SelectableText(props: r<{ text: string; sentAt: number }>) {
  const theme = useTheme();
  return (
    <ScrollView
      contentContainerStyle={{ padding: theme.space.xl }}
      contentInsetAdjustmentBehavior="automatic"
    >
      <MessageText
        parts={messageParts(props.text, props.sentAt)}
        color="foreground"
        onOpen={(target) => void openLink(target, theme.platform)}
        selectable
      />
    </ScrollView>
  );
}
