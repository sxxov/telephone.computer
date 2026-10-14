import { Pressable, StyleSheet, Text, View } from "react-native";
import { invalidationText, type MemoryRow } from "../history";

export type MemoryRowProps = {
  memory: MemoryRow;
  /** Brings a replacement into view. */
  onShow: (id: string) => void;
};

function dateLabel(memory: r<MemoryRow>): string {
  const start = memory.sourceStartAt.slice(0, 10);
  const end = memory.sourceEndAt.slice(0, 10);
  return start === end ? start : `${start} to ${end}`;
}

/**
 * One memory and its history (C31): a superseded memory is struck through
 * and links to the memories that replaced it; an invalidated one says why.
 */
export function MemoryRowView(props: r<MemoryRowProps>) {
  const { memory } = props;
  const superseded = memory.status === "superseded";
  return (
    <View style={styles.row}>
      <Text
        style={[
          styles.text,
          superseded && styles.struck,
          memory.status === "invalidated" && styles.muted,
        ]}
      >
        {memory.text}
      </Text>
      <Text style={styles.meta}>{dateLabel(memory)}</Text>
      {superseded &&
        (memory.replacements.length === 0 ? (
          <Text style={styles.meta}>Replaced by a newer memory.</Text>
        ) : (
          memory.replacements.map(
            (replacement: r<{ id: string; text: string | null }>) => (
              <Pressable
                key={replacement.id}
                accessibilityRole="link"
                onPress={() => props.onShow(replacement.id)}
              >
                <Text numberOfLines={2} style={styles.link}>
                  Replaced by:{" "}
                  {replacement.text ?? "a memory further down the list"}
                </Text>
              </Pressable>
            ),
          )
        ))}
      {memory.status === "invalidated" && (
        <Text style={styles.reason}>{invalidationText(memory.reasons)}</Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingVertical: 12,
    gap: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#aab6bd",
  },
  text: { color: "#101820", fontSize: 16 },
  struck: { textDecorationLine: "line-through", color: "#35454f" },
  muted: { color: "#35454f" },
  meta: { color: "#35454f", fontSize: 13 },
  link: { color: "#204d75", fontSize: 14, fontWeight: "600" },
  reason: { color: "#7a3b00", fontSize: 14 },
});
