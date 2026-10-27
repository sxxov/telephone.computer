import { useState, type ReactNode } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { HIDDEN } from "../primitives/a11y";
import { Text } from "../primitives/Text";
import { useTheme } from "../theme/useTheme";

/** The widths a title line's parts take (the line, the words, the account), and the words they were taken for. */
type Widths = {
  of: string | null;
  line: number | null;
  words: number | null;
  account: number | null;
};

const NONE: Widths = { of: null, line: null, words: null, account: null };

/**
 * Keeps one part's width as it is laid out, for the words it is laid out
 * with: a row a list reuses for another chat starts its measures afresh, and
 * the old ones never decide for the new words. The width is read at once: the
 * event is gone by the time a state update runs.
 */
function measured(
  part: "line" | "words" | "account",
  of: string,
  set: (update: (now: r<Widths>) => Widths) => void,
) {
  return (event: r<LayoutChangeEvent>) => {
    const { width } = event.nativeEvent.layout;
    set((now: r<Widths>) => ({
      ...(now.of === of ? now : NONE),
      of,
      [part]: width,
    }));
  };
}

/**
 * A title line's quieter closing words, the account a chat is on (AD0-53):
 * drawn whole or not at all. Cut short by an ellipsis it read "~Ben ·…", a
 * separator with nothing after it, so it is shown only when the title's
 * words and the account both fit the line; otherwise the words keep the
 * line and take the ellipsis themselves. Each part is measured at its own
 * width in a hidden copy, so the choice is made from what the device draws
 * at this text size, not from a guess at it. `of` names the words drawn (the
 * title, its note and the account), which the measures are valid for.
 */
export function TitleAccount(
  props: r<{ words: ReactNode; account: string; of: string }>,
) {
  const theme = useTheme();
  const [state, setWidths] = useState<Widths>(NONE);
  const gap = theme.spacing[1];
  const { line, words, account } = state.of === props.of ? state : NONE;
  const fits =
    line !== null &&
    words !== null &&
    account !== null &&
    words + gap + account <= line;
  const mark = (
    <Text textStyle="rowTitle" tone="secondary" lines={1}>
      {`· ${props.account}`}
    </Text>
  );
  return (
    <View
      style={{ flexDirection: "row", alignItems: "center" }}
      onLayout={measured("line", props.of, setWidths)}
    >
      <View style={{ flexShrink: 1, minWidth: 0 }}>{props.words}</View>
      {fits && <View style={{ flexShrink: 0, paddingLeft: gap }}>{mark}</View>}
      {/* The same parts, unseen and unconstrained by each other, for their widths. */}
      <View
        {...HIDDEN}
        pointerEvents="none"
        style={{ position: "absolute", opacity: 0, flexDirection: "row" }}
      >
        <View onLayout={measured("words", props.of, setWidths)}>
          {props.words}
        </View>
        <View onLayout={measured("account", props.of, setWidths)}>{mark}</View>
      </View>
    </View>
  );
}
