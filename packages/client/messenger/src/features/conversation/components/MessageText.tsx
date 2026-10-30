import type { ReactNode } from "react";
import { tieEndChars } from "../../../lib/tie";
import { LinkText, Text } from "../../../ui";
import { linkLabel, type LinkTarget, type TextPart } from "../message-links";

export type MessageTextProps = {
  parts: readonly TextPart[];
  /**
   * The words' colour role: `default` in an incoming bubble, `onMine` in
   * the person's own, `secondary` for a removed message. Links take it too.
   */
  tone: "default" | "onMine" | "secondary";
  /** What a tap on a link does. */
  onOpen: (target: r<LinkTarget>) => void;
  /** A long press on a link starts the message's options too, as a long press on the rest of the bubble does. */
  onLongPress?: () => void;
  /** The person can select the words, as in the system's own text. */
  selectable?: boolean;
  /** Laid inline after the words: the bubble's time slot. */
  tail?: ReactNode;
};

/**
 * A message's words with its links tappable (NU-08, DC-36). Each link is the
 * kit's `LinkText` in the colour of the words around it (an accent link
 * would vanish on the user's own accent bubble), underlined, and named to a
 * screen reader for what it does. A message with no link is its text alone.
 */
export function MessageText(props: r<MessageTextProps>) {
  const [only] = props.parts;
  const plain = props.parts.length === 1 && only?.kind === "text";
  // Drawn words never leave one Chinese character alone on a bubble's last line (AD1-10); words the person selects are theirs as they are.
  const drawn = (words: string) =>
    props.selectable === true ? words : tieEndChars(words);
  return (
    <Text
      textStyle="body"
      tone={props.tone}
      message
      {...(props.selectable === undefined
        ? {}
        : { selectable: props.selectable })}
      {...(props.tail === undefined ? {} : { tail: props.tail })}
    >
      {plain
        ? drawn(only.text)
        : props.parts.map((part: r<TextPart>, index: number) =>
            part.kind === "text" ? (
              index === props.parts.length - 1 ? (
                drawn(part.text)
              ) : (
                part.text
              )
            ) : (
              <LinkText
                key={index}
                label={part.text}
                tone="text"
                accessibilityLabel={linkLabel(part)}
                onPress={() => props.onOpen(part.target)}
                {...(props.onLongPress === undefined
                  ? {}
                  : { onLongPress: props.onLongPress })}
              />
            ),
          )}
    </Text>
  );
}
