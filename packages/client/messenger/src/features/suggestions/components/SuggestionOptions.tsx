import { SUGGESTION_OPTIONS } from "@common/contracts/limits";
import {
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import type { SlotView } from "../slot";

// One single-line option preview: 16 pt text with its padding.
const OPTION_ROW_HEIGHT = 40;

export type SuggestionOptionsProps = {
  view: SlotView;
  /** Fills the composer with the option's full text; sending stays explicit (C104). */
  onPick: (text: string) => void;
  onRetry: () => void;
  /** Opens the magic wand for this target; null outside a paid group. */
  onRefine: (() => void) | null;
};

/** The first row's text in a state without options. */
function statusText(view: r<SlotView>): string {
  switch (view.kind) {
    case "loading":
      return "Reading suggestions…";
    case "generating":
      return "Preparing suggestions…";
    case "note":
    case "unavailable":
      return view.text;
    case "options":
    case "neutral":
      return "";
  }
}

function OptionRow(
  props: r<{
    text: string | undefined;
    height: number;
    onPick: (text: string) => void;
  }>,
) {
  const { text } = props;
  if (text === undefined)
    return (
      <Text numberOfLines={1} style={[styles.row, { height: props.height }]} />
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint="Puts this reply in the message field"
      onPress={() => props.onPick(text)}
      style={[styles.press, { height: props.height }]}
    >
      <Text numberOfLines={1} style={styles.option}>
        {text}
      </Text>
    </Pressable>
  );
}

/**
 * A target's suggestion slot: up to `SUGGESTION_OPTIONS` single-line option
 * previews (C104), or the slot's state, then its actions. It keeps the same
 * size at any font scale in every state, so late, fewer or no options never
 * move the chat (suggest.md layout contract).
 */
export function SuggestionOptions(props: r<SuggestionOptionsProps>) {
  const { fontScale } = useWindowDimensions();
  const height = OPTION_ROW_HEIGHT * fontScale;
  const { view } = props;
  const options = view.kind === "options" ? view.options : [];
  const status = statusText(view);
  const retry = view.kind === "unavailable" && view.retry;
  return (
    <View
      accessibilityLabel="Reply suggestions"
      style={[styles.slot, { minHeight: (SUGGESTION_OPTIONS + 1) * height }]}
    >
      {Array.from({ length: SUGGESTION_OPTIONS }, (_unused, index) =>
        view.kind === "options" ? (
          <OptionRow
            key={index}
            text={options[index]}
            height={height}
            onPick={props.onPick}
          />
        ) : (
          <Text
            key={index}
            numberOfLines={1}
            accessibilityLiveRegion={index === 0 ? "polite" : "none"}
            style={[styles.row, styles.status, { height }]}
          >
            {index === 0 ? status : ""}
          </Text>
        ),
      )}
      <View style={[styles.actions, { height }]}>
        {retry && (
          <Pressable accessibilityRole="button" onPress={props.onRetry}>
            <Text style={styles.link}>Try again</Text>
          </Pressable>
        )}
        {props.onRefine !== null && (
          <Pressable accessibilityRole="button" onPress={props.onRefine}>
            <Text style={styles.link}>Refine draft</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  slot: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#aab6bd",
    paddingHorizontal: 14,
    backgroundColor: "#f1f4f6",
  },
  row: { fontSize: 16, lineHeight: 22, paddingVertical: 9 },
  press: { justifyContent: "center" },
  option: { color: "#101820", fontSize: 16, lineHeight: 22 },
  status: { color: "#35454f" },
  actions: { flexDirection: "row", alignItems: "center", gap: 18 },
  link: { color: "#204d75", fontSize: 14, fontWeight: "600" },
});
