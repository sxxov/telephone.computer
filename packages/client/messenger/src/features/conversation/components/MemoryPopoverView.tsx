import { Pressable, View } from "react-native";
import { Chip } from "../../../ui/components/Chip";
import { Icon } from "../../../ui/components/Icon";
import { ScrollEdge } from "../../../ui/components/ScrollEdge";
import { Text } from "../../../ui/components/Text";
import { HIT_TARGET } from "../../../ui/theme/scale";
import { useTheme } from "../../../ui/theme/useTheme";
import type { MemoryEntry } from "../memory-marks";

export type MemoryPopoverViewProps = {
  /** The first memories of the message, in the order the API lists them. */
  entries: readonly MemoryEntry[];
  /** How many memories cite the message: one shows a single row; several add "View all". */
  count: number;
  /** Opens one memory's sources. */
  onOpenMemory: (id: string) => void;
  /** Opens this chat's memories in Search. */
  onViewAll: () => void;
};

/** The second memory shows this much of itself, under a fade. */
const FADED_HEIGHT = HIT_TARGET;

/** What a memory whose text this phone cannot read says. */
const SHARED_TEXT = "A memory shared with your Space";

function chipOf(entry: r<MemoryEntry>): string {
  return entry.owner === "yours" ? "Yours" : "Shared";
}

/** One memory: its text and whose it is. Tapping it opens its sources. */
function MemoryRow(
  props: r<{
    entry: MemoryEntry;
    faded: boolean;
    onOpen: (id: string) => void;
  }>,
) {
  const theme = useTheme();
  const text = props.entry.text ?? SHARED_TEXT;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${text}. ${chipOf(props.entry)}`}
      accessibilityHint="Opens where it came from"
      onPress={() => props.onOpen(props.entry.id)}
      style={{
        minHeight: HIT_TARGET,
        gap: theme.space.xs,
        paddingHorizontal: theme.space.md,
        paddingVertical: theme.space.sm,
        ...(props.faded ? { height: FADED_HEIGHT, overflow: "hidden" } : {}),
      }}
    >
      <Text role="body" numberOfLines={props.faded ? 1 : 4}>
        {text}
      </Text>
      <Chip
        label={chipOf(props.entry)}
        tone={props.entry.owner === "yours" ? "tint" : "neutral"}
        strong={props.entry.owner === "yours"}
      />
      {props.faded && (
        <ScrollEdge edge="bottom" height={FADED_HEIGHT} color="surfaceSheet" />
      )}
    </Pressable>
  );
}

/**
 * What the memory sparkle opens: one memory in full with its owner chip; or
 * the first in full, the second fading out under a gradient, and a "View all
 * message memories…" row. Tapping a memory opens its sources.
 */
export function MemoryPopoverView(props: r<MemoryPopoverViewProps>) {
  const theme = useTheme();
  const [first, second] = props.entries;
  return (
    <View accessibilityLabel="Message memories">
      {first !== undefined && (
        <MemoryRow entry={first} faded={false} onOpen={props.onOpenMemory} />
      )}
      {props.count > 1 && second !== undefined && (
        <MemoryRow entry={second} faded onOpen={props.onOpenMemory} />
      )}
      {props.count > 1 && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="View all message memories"
          onPress={props.onViewAll}
          style={{
            minHeight: HIT_TARGET,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: theme.space.sm,
            paddingHorizontal: theme.space.md,
          }}
        >
          <Text role="callout" strong color="tint">
            View all message memories…
          </Text>
          <Icon name="forward" size={16} color="labelTertiary" />
        </Pressable>
      )}
    </View>
  );
}
