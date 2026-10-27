import { useRef, useState } from "react";
import { PanResponder, Text as NativeTextView, View } from "react-native";
import { useTheme } from "../../theme/useTheme";
import { HIDDEN } from "../../primitives/a11y";
import type { Layout } from "../../primitives/placement";

/**
 * The strip is as wide as the list's 16 point margin, so it sits in the
 * margin beside the rows, never over them (AD0-41); a letter is 15 tall, as
 * iOS's own index is.
 */
const WIDTH = 16;
const LETTER_HEIGHT = 15;
/** The strip takes touches this far to its left too, so it is 44 points wide to a finger. */
const REACH = 28;

export type LetterIndexProps = {
  /** The letters, top to bottom: "A" to "Z", then "#". */
  letters: readonly string[];
  /** Jumps the list to the letter under the finger; called again as the finger crosses each letter. */
  onSelect: (letter: string) => void;
  layout?: Layout | undefined;
};

/** The letter at `y` points from the strip's top, or the nearest end. */
function letterAt(letters: readonly string[], y: number): string | undefined {
  const index = Math.floor(y / LETTER_HEIGHT);
  return letters[Math.min(letters.length - 1, Math.max(0, index))];
}

/**
 * The touch handling of the strip: the responder that jumps to the letter
 * under the finger and follows it, whether the person is touching, the letter
 * last jumped to, and the step an assistive technology takes (one letter).
 */
function useScrub(props: r<LetterIndexProps>) {
  const [touching, setTouching] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const shown = useRef<string | null>(null);
  const select = (letter: string | undefined) => {
    if (letter === undefined || letter === shown.current) return;
    shown.current = letter;
    setCurrent(letter);
    latest.current.onSelect(letter);
  };
  const end = () => {
    setTouching(false);
    shown.current = null;
  };
  const at = (y: number) => select(letterAt(latest.current.letters, y));
  const responder = (useRef<ReturnType<typeof PanResponder.create> | null>(
    null,
  ).current ??= PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    // Another view must not take a drag that started on the strip, as it would a list's scroll.
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (event) => {
      setTouching(true);
      at(event.nativeEvent.locationY);
    },
    onPanResponderMove: (event) => at(event.nativeEvent.locationY),
    onPanResponderRelease: end,
    onPanResponderTerminate: end,
  }));
  const step = (by: number) => {
    const letters = latest.current.letters;
    const from = shown.current === null ? -1 : letters.indexOf(shown.current);
    select(letters[Math.min(letters.length - 1, Math.max(0, from + by))]);
  };
  return { responder, touching, current, step };
}

/**
 * The section index down the edge of an alphabetical list, as iOS draws it:
 * touching a letter jumps to it, and dragging along the strip scrubs through
 * the letters, jumping at each. It is one touch target (a drag cannot start on
 * a letter and be lost to a neighbour), tinted 11 pt letters that the strip's
 * wash shows are being touched. A screen reader finds it as one adjustable
 * element: swipe up or down to move a letter.
 */
export function LetterIndex(props: r<LetterIndexProps>) {
  const theme = useTheme();
  const scrub = useScrub(props);
  const style = theme.textStyle.micro;
  const { maxFontSizeMultiplier, ...type } = style.rn;
  return (
    <View
      {...scrub.responder.panHandlers}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel="Jump to letter"
      accessibilityValue={{ text: scrub.current ?? "" }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(event) =>
        scrub.step(event.nativeEvent.actionName === "increment" ? 1 : -1)
      }
      hitSlop={{ left: REACH }}
      style={[
        {
          width: WIDTH,
          alignItems: "center",
          borderRadius: WIDTH / 2,
          backgroundColor: scrub.touching
            ? theme.color.surface.screen.inset
            : "transparent",
        },
        props.layout,
      ]}
    >
      {props.letters.map((letter: string) => (
        <View
          {...HIDDEN}
          key={letter}
          pointerEvents="none"
          style={{
            width: WIDTH,
            height: LETTER_HEIGHT,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <NativeTextView
            dynamicTypeRamp={style.ramp}
            maxFontSizeMultiplier={maxFontSizeMultiplier}
            style={[type, { color: theme.color.accent.fill }]}
          >
            {letter}
          </NativeTextView>
        </View>
      ))}
    </View>
  );
}
