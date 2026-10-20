import { View } from "react-native";
import { formatDay } from "../../../lib/format";
import { Icon } from "../../../ui/components/Icon";
import { PlainRow, RowDivider } from "../../../ui/components/PlainRow";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { invalidationText, type MemoryRow } from "../history";

export type MemoryRowProps = {
  memory: MemoryRow;
  /** The time the row is drawn at, for the year of its dates. */
  now: number;
  /** Brings a replacement into view. */
  onShow: (id: string) => void;
};

/**
 * The days the memory's messages were sent on, on the phone's calendar: one
 * day, or the first and last ("12 Oct to 14 Oct"). Two instants on the same
 * local day are one day, wherever the server's UTC day would cut them.
 */
function dateLabel(memory: r<MemoryRow>, now: number): string {
  const start = formatDay(memory.sourceStartAt, { now });
  const end = formatDay(memory.sourceEndAt, { now });
  return start === end || end === "" ? start : `${start} to ${end}`;
}

/**
 * One memory and its history (C31) as a row of the plain list: a superseded
 * memory is struck through and links to the memories that replaced it, each
 * link a full-height row with the system's press highlight; an invalidated one
 * says why. A divider closes it on iOS.
 */
export function MemoryRowView(props: r<MemoryRowProps>) {
  const theme = useTheme();
  const { memory } = props;
  const superseded = memory.status === "superseded";
  const quiet = superseded || memory.status === "invalidated";
  return (
    <View>
      <View
        style={{
          gap: theme.space.xs,
          paddingHorizontal: theme.space.lg,
          paddingVertical: theme.space.md,
        }}
      >
        <Text
          role="body"
          strike={superseded}
          color={quiet ? "mutedForeground" : "foreground"}
        >
          {memory.text}
        </Text>
        <Text role="caption" color="mutedForeground">
          {dateLabel(memory, props.now)}
        </Text>
        {memory.status === "invalidated" && (
          <Text role="caption" color="failure">
            {invalidationText(memory.reasons)}
          </Text>
        )}
        {superseded && memory.replacements.length === 0 && (
          <Text role="caption" color="mutedForeground">
            Replaced by a newer memory.
          </Text>
        )}
      </View>
      {superseded &&
        memory.replacements.map(
          (replacement: r<{ id: string; text: string | null }>) => (
            <PlainRow
              key={replacement.id}
              tinted
              leading={<Icon name="replacedBy" size={16} color="primary" />}
              title={`Replaced by: ${replacement.text ?? "a memory further down the list"}`}
              accessibilityHint="Shows the newer memory"
              onPress={() => props.onShow(replacement.id)}
            />
          ),
        )}
      <RowDivider inset="none" />
    </View>
  );
}
