import { useState } from "react";
import { Text as NativeText } from "react-native";
import { Text } from "../../../ui/components/Text";
import type { ColorRole } from "../../../ui/theme/theme";
import { useTheme } from "../../../ui/theme/useTheme";
import { linkLabel, type LinkTarget, type TextPart } from "../message-links";

export type MessageTextProps = {
  parts: readonly TextPart[];
  color: ColorRole;
  /** What a tap on a link does. */
  onOpen: (target: r<LinkTarget>) => void;
  /** A long press on a link starts the message's options too, as a long press on the rest of the bubble does. */
  onLongPress?: () => void;
  /** The person can select the words, as in the system's own text. */
  selectable?: boolean;
};

/**
 * One link inside the text: underlined in the text's own colour (an accent
 * link would vanish on the user's own accent bubble), with the pressed
 * highlight behind it while it is held, and a link to a screen reader.
 */
function Link(
  props: r<{
    part: Extract<TextPart, { kind: "link" }>;
    onOpen: MessageTextProps["onOpen"];
    onLongPress?: () => void;
  }>,
) {
  const theme = useTheme();
  const [pressed, setPressed] = useState(false);
  return (
    <NativeText
      accessibilityRole="link"
      accessibilityLabel={linkLabel(props.part)}
      onPress={() => props.onOpen(props.part.target)}
      onLongPress={props.onLongPress}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[
        { textDecorationLine: "underline" },
        pressed && { backgroundColor: theme.tokens.pressed },
      ]}
    >
      {props.part.text}
    </NativeText>
  );
}

/**
 * A message's words with its links tappable (NU-08). A message with no link
 * is its text alone, as a plain `Text`.
 */
export function MessageText(props: r<MessageTextProps>) {
  const [only] = props.parts;
  const plain = props.parts.length === 1 && only?.kind === "text";
  return (
    <Text
      role="body"
      color={props.color}
      {...(props.selectable === undefined
        ? {}
        : { selectable: props.selectable })}
    >
      {plain
        ? only.text
        : props.parts.map((part: r<TextPart>, index: number) =>
            part.kind === "text" ? (
              part.text
            ) : (
              <Link
                key={index}
                part={part}
                onOpen={props.onOpen}
                {...(props.onLongPress === undefined
                  ? {}
                  : { onLongPress: props.onLongPress })}
              />
            ),
          )}
    </Text>
  );
}
