import { View } from "react-native";
import { Icon } from "../../primitives/Icon";
import { Stack } from "../../primitives/Stack";
import { Text } from "../../primitives/Text";
import { Touchable } from "../../primitives/Touchable";
import { useTheme } from "../../theme/useTheme";

/** The glyph before the name: a document, or a voice message's waveform (AD0-96). */
type MessageFileIcon = "document" | "voice";

export type MessageFileProps = {
  /** What it is, or what is happening to it while it is on its way: "Voice message", "Opening…". */
  title: string;
  /** What it is, as a glyph: a document by default. */
  icon?: MessageFileIcon;
  /** Opens it in the system's viewer; without it the attachment is only named. */
  onOpen?: () => void;
  /** What a screen reader says for the button that opens it: "Open Voice message". */
  openLabel?: string;
  /** It was asked for and is on its way; it cannot be asked for again. */
  busy?: boolean;
};

/**
 * An attachment that is not a photo, named by what it is (a voice message, a
 * video, a file) in a message (ui.md 3.2). It opens in the system's viewer
 * when pressed, holds still while it is on its way, and is only a name where
 * the message cannot open it.
 */
export function MessageFile(props: r<MessageFileProps>) {
  const theme = useTheme();
  const row = (
    <Stack direction="horizontal" gap="item" align="center">
      <Icon
        name={props.icon ?? "document"}
        size="supporting"
        tone="secondary"
      />
      <Text textStyle="supporting" tone="secondary">
        {props.title}
      </Text>
    </Stack>
  );
  if (props.onOpen === undefined) return row;
  return (
    <Touchable
      onPress={props.onOpen}
      busy={props.busy === true}
      {...(props.openLabel === undefined
        ? {}
        : { accessibilityLabel: props.openLabel })}
    >
      {/* The press target reaches the platform's minimum around the row. */}
      <View style={{ minHeight: theme.size.hit, justifyContent: "center" }}>
        {row}
      </View>
    </Touchable>
  );
}
