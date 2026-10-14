import { MAX_REFINE_INSTRUCTION_LENGTH } from "@common/contracts/limits";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import type { RefinementState } from "../refinements";

export type RefinePanelProps = {
  state: RefinementState;
  /** The wand is open for a target; false shows only an ended refinement. */
  open: boolean;
  instruction: string;
  onInstruction: (text: string) => void;
  onRefine: () => void;
  onClose: () => void;
};

/** What the wand's line says about its refinement. */
function stateText(state: r<RefinementState>): string | null {
  switch (state.kind) {
    case "idle":
      return null;
    case "asking":
    case "running":
      return "Refining your draft…";
    case "filled":
      return "Your draft was refined. Check it before sending.";
    case "stale":
      return "Your draft changed, so the refinement was not used.";
    case "failed":
      return state.reason;
  }
}

/**
 * The magic wand above the composer (U06): an optional instruction for the
 * revision, and how the last one went. It revises the draft only; sending
 * stays explicit (C104).
 */
export function RefinePanel(props: r<RefinePanelProps>) {
  const text = stateText(props.state);
  const busy = props.state.kind === "asking" || props.state.kind === "running";
  if (!props.open && text === null) return null;
  return (
    <View accessibilityLabel="Refine draft" style={styles.panel}>
      {props.open && (
        <View style={styles.line}>
          <TextInput
            accessibilityLabel="How to refine the draft"
            maxLength={MAX_REFINE_INSTRUCTION_LENGTH}
            onChangeText={props.onInstruction}
            placeholder="How should it change? (optional)"
            style={styles.input}
            value={props.instruction}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: busy }}
            disabled={busy}
            onPress={props.onRefine}
            style={[styles.button, busy && styles.disabled]}
          >
            <Text style={styles.buttonText}>Refine</Text>
          </Pressable>
        </View>
      )}
      <View style={styles.line}>
        {text !== null && (
          <Text accessibilityLiveRegion="polite" style={styles.status}>
            {text}
          </Text>
        )}
        <Pressable accessibilityRole="button" onPress={props.onClose}>
          <Text style={styles.link}>Close</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    gap: 6,
    paddingHorizontal: 12,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#aab6bd",
  },
  line: { flexDirection: "row", alignItems: "center", gap: 8 },
  input: {
    flex: 1,
    minHeight: 40,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: "#70818b",
    borderRadius: 10,
    fontSize: 15,
    color: "#101820",
  },
  button: {
    minHeight: 40,
    justifyContent: "center",
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: "#204d75",
  },
  disabled: { opacity: 0.45 },
  buttonText: { color: "#ffffff", fontSize: 15, fontWeight: "600" },
  status: { flex: 1, color: "#35454f", fontSize: 14 },
  link: { color: "#204d75", fontSize: 14, fontWeight: "600" },
});
