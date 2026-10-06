import type { SuggestionState } from "@telephone/contracts/suggestions";
import {
  useWindowDimensions,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

interface SuggestionSlotProps {
  state: r<SuggestionState> | null;
  stale?: boolean;
  onAccept(ready: r<Extract<SuggestionState, { kind: "ready" }>>): void;
}

export function SuggestionSlot(props: r<SuggestionSlotProps>) {
  const { fontScale } = useWindowDimensions();
  const slotHeight = 88 * fontScale;
  const ready = props.state?.kind === "ready" ? props.state : null;
  const statusText =
    props.state === null
      ? "Suggestion status unknown"
      : props.state.kind === "pending"
        ? "Preparing a suggestion…"
        : props.state.kind === "context_required"
          ? "More conversation context is needed"
          : props.state.kind === "unavailable"
            ? props.state.retryable
              ? "Suggestion temporarily unavailable"
              : "Suggestion unavailable"
            : null;

  return (
    <View
      accessibilityLabel="Common group suggestion"
      style={[styles.slot, { height: slotHeight }]}
    >
      {ready !== null ? (
        <>
          <Text numberOfLines={2} style={styles.suggestion}>
            {ready.text}
          </Text>
          <Pressable
            accessibilityRole="button"
            disabled={props.stale === true}
            onPress={() => props.onAccept(ready)}
            style={styles.accept}
          >
            <Text style={styles.acceptText}>
              {props.stale
                ? "Draft changed · Refresh to use"
                : "Use suggestion"}
            </Text>
          </Pressable>
        </>
      ) : (
        <Text accessibilityLiveRegion="polite" style={styles.status}>
          {statusText}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  slot: {
    justifyContent: "center",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#aab6bd",
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: "#f1f4f6",
  },
  suggestion: { color: "#101820", fontSize: 16 },
  status: { color: "#35454f", fontSize: 15 },
  accept: { alignSelf: "flex-start", marginTop: 6, paddingVertical: 4 },
  acceptText: { color: "#204d75", fontSize: 14, fontWeight: "600" },
});
