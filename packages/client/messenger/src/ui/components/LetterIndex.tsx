import { Pressable, View } from "react-native";
import { useTheme } from "../theme/useTheme";
import type { Layout } from "./layout";
import { pressFeedback } from "./press";
import { Text } from "./Text";

/** The strip is 28 points wide; a letter is 15 tall, as iOS's own index is. */
const WIDTH = 28;
const LETTER_HEIGHT = 15;

export type LetterIndexProps = {
  /** The letters, top to bottom: "A" to "Z", then "#". */
  letters: readonly string[];
  /** Jumps the list to the letter. */
  onSelect: (letter: string) => void;
  layout?: Layout | undefined;
};

/**
 * The A to Z strip down the edge of an alphabetical list. Each letter jumps
 * the list. The letters are 11 pt tint text, as small and close as the system
 * index's, so a letter's touch area is as tall as the letter and 44 pt wide.
 * A pressed letter dims (iOS) or ripples (Android).
 */
export function LetterIndex(props: r<LetterIndexProps>) {
  const theme = useTheme();
  return (
    <View
      accessibilityLabel="Jump to letter"
      style={[{ width: WIDTH, alignItems: "center" }, props.layout]}
    >
      {props.letters.map((letter: string) => (
        <Pressable
          key={letter}
          accessibilityRole="button"
          accessibilityLabel={`Jump to ${letter}`}
          hitSlop={{ left: 8, right: 8 }}
          onPress={() => props.onSelect(letter)}
          {...pressFeedback(theme, {
            width: WIDTH,
            height: LETTER_HEIGHT,
            alignItems: "center",
            justifyContent: "center",
          })}
        >
          <Text role="micro" color="tint">
            {letter}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
