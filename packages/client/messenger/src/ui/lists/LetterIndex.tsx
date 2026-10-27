import { useRef } from "react";
import { Animated, View } from "react-native";
import { FastScroller } from "../patterns/parts/fastScroller";
import { useTheme } from "../theme/useTheme";
import { LetterIndex as Strip } from "./native/LetterStrip";

export type LetterIndexProps = {
  letters: readonly string[];
  /** The letter the person's finger is on. */
  onChange: (letter: string) => void;
};

/** The shortest track, in touch targets: five fingers' width. */
const LETTER_TRACK_TARGETS = 5;

/** The letter at a share of the track, from 0 (the first) to 1 (the last). */
function letterAt(letters: readonly string[], share: number): string | null {
  if (letters.length === 0) return null;
  const at = Math.min(letters.length - 1, Math.floor(share * letters.length));
  return letters[at] ?? null;
}

/**
 * Android: Material's fast scroller (a thumb, and a bubble with the letter
 * while it is dragged), never the iOS letter column (AD0-102): the thumb
 * follows the finger over the track, and each letter it crosses is reported.
 */
function FastLetters(props: r<LetterIndexProps>) {
  const theme = useTheme();
  const progress = useRef(new Animated.Value(0)).current;
  return (
    // Its room is its list's; alone it keeps a track long enough to drag.
    <View style={{ flex: 1, minHeight: theme.size.hit * LETTER_TRACK_TARGETS }}>
      <FastScroller
        progress={progress}
        letterAt={(share: number) => letterAt(props.letters, share)}
        onScrub={(share: number) => {
          progress.setValue(share);
          const letter = letterAt(props.letters, share);
          if (letter !== null) props.onChange(letter);
        }}
      />
    </View>
  );
}

/**
 * The letter control beside a long list grouped by letter: iOS's A–Z column,
 * Android's fast scroller. A letter jumps the list to the first group at or
 * after it.
 */
export function LetterIndex(props: r<LetterIndexProps>) {
  if (useTheme().platform === "android") return <FastLetters {...props} />;
  return <Strip letters={props.letters} onSelect={props.onChange} />;
}
