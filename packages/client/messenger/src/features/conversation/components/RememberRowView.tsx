import { View } from "react-native";
import { ActionRow } from "../../../ui/components/ActionRow";
import { Icon } from "../../../ui/components/Icon";
import { RowAction } from "../../../ui/components/RowAction";
import { Text } from "../../../ui/components/Text";
import { HIT_TARGET } from "../../../ui/theme/scale";
import { useTheme } from "../../../ui/theme/useTheme";
import { rememberText, type RememberRow } from "../remember-row";

export type RememberRowViewProps = {
  row: RememberRow;
  /** The Space the chat is in; null for a chat in none, which saves to the user's own memories. */
  space: string | null;
  /** Asks for the memory: from Remember this, and from a failed row's "Try again". */
  onRemember: () => void;
  onUndo: (memoryId: string) => void;
};

/** A line that tells how the request stands: a mark, the words, and Undo once a memory exists. */
function Status(props: r<RememberRowViewProps>) {
  const theme = useTheme();
  const { row } = props;
  const saved = row.kind === "saved";
  return (
    <View
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      style={{
        minHeight: HIT_TARGET,
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space.sm - 2,
        paddingLeft: theme.space.lg,
        paddingRight: saved ? theme.space.xs : theme.space.lg,
      }}
    >
      <Icon
        name={saved ? "check" : "clock"}
        size={18}
        color={saved && row.undoFailed ? "error" : "tint"}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          role="callout"
          color={saved && row.undoFailed ? "error" : "label"}
          numberOfLines={1}
        >
          {rememberText(row, props.space)}
        </Text>
      </View>
      {saved && (
        <RowAction
          label="Undo"
          accessibilityLabel="Undo remember this"
          onPress={() => props.onUndo(row.memoryId)}
        />
      )}
    </View>
  );
}

/**
 * The long-press menu's Remember this row, which turns into its own
 * confirmation. Asking shows a pending line until the request finishes; once
 * there is a memory it reads "Saved to Family memories" (or "Saved to your
 * memories") with Undo, which takes the memory back and returns the row to
 * Remember this. A request that did not give a memory says so, and a failure
 * can be asked again.
 */
export function RememberRowView(props: r<RememberRowViewProps>) {
  const { row } = props;
  if (row.kind === "idle")
    return (
      <ActionRow
        label="Remember this"
        icon="memory"
        tone="tint"
        onPress={props.onRemember}
        accessibilityHint="Makes a memory from this message"
      />
    );
  if (row.kind === "failed")
    return (
      <ActionRow
        label={rememberText(row, props.space)}
        icon="memory"
        tone="tint"
        onPress={props.onRemember}
        accessibilityHint="Asks for the memory again"
      />
    );
  return <Status {...props} />;
}
