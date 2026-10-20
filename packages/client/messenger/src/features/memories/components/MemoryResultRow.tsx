import { Pressable, View } from "react-native";
import { formatDay } from "../../../lib/format";
import { Chip } from "../../../ui/components/Chip";
import { Icon } from "../../../ui/components/Icon";
import { NetworkBadge } from "../../../ui/components/NetworkBadge";
import { pressFeedback } from "../../../ui/components/press";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import {
  ownerLabel,
  sourceCountLabel,
  spaceLabel,
  type MemoryResult,
} from "../results";

export type MemoryResultRowProps = {
  memory: MemoryResult;
  /** The time the row is drawn at, for its dates. */
  now: number;
  /** Opens the memory's sources. */
  onOpenSources: (memory: r<MemoryResult>) => void;
};

/** What a replaced memory says about what replaced it. */
function replacedText(memory: r<MemoryResult>): string {
  return memory.replacedBy === null || memory.replacedBy.text === null
    ? "Replaced by a newer memory"
    : `Replaced by “${memory.replacedBy.text}”`;
}

/** What a screen reader says for the whole row. */
function rowLabel(memory: r<MemoryResult>, now: number): string {
  return [
    memory.replacedBy === null ? memory.text : `${memory.text}, replaced`,
    ownerLabel(memory.owner),
    `${memory.chat.title}, ${formatDay(memory.at, { now })}`,
    memory.spaceName === null ? null : spaceLabel(memory.spaceName),
    sourceCountLabel(memory.citations.length),
  ]
    .filter((part: string | null) => part !== null && part !== "")
    .join(". ");
}

/** What replaced a memory, under its struck-through text. */
function Replacement(props: r<{ memory: MemoryResult }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: theme.space.sm - 2,
      }}
    >
      <Icon name="replacedBy" size={16} color="mutedForeground" />
      <View style={{ flex: 1 }}>
        <Text role="caption" color="mutedForeground" numberOfLines={2}>
          {replacedText(props.memory)}
        </Text>
      </View>
    </View>
  );
}

/** The owner chip and the source chip: the chat's badge, name and the date. */
function Chips(props: r<{ memory: MemoryResult; now: number }>) {
  const theme = useTheme();
  const { memory } = props;
  const date = formatDay(memory.at, { now: props.now });
  return (
    <View
      style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space.sm }}
    >
      <Chip
        label={ownerLabel(memory.owner)}
        tone={memory.owner.kind === "own" ? "tint" : "neutral"}
        // iOS: a chip's words are a fact like the source chip's, in the regular weight (DR-15, `9b72fd09`).
        strong={theme.platform !== "ios"}
      />
      <Chip
        label={
          date === "" ? memory.chat.title : `${memory.chat.title} · ${date}`
        }
        leading={
          memory.chat.network === null ? undefined : (
            <NetworkBadge
              network={memory.chat.network}
              ring="background"
              decorative
            />
          )
        }
      />
    </View>
  );
}

/**
 * The Space the memory is shared in, and how many messages it cites. On iOS
 * the count reads like a row's trailing value, in the secondary label colour
 * with the disclosure chevron, not black (DR-15, `9b72fd09`, `1a845b29`).
 */
function Footer(props: r<{ memory: MemoryResult }>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const { memory } = props;
  return (
    <View
      style={{
        minHeight: 32,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: theme.space.sm,
      }}
    >
      <View
        style={{
          flex: 1,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.sm - 2,
        }}
      >
        {memory.spaceName !== null && (
          <>
            <Icon name="space" size={16} color="mutedForeground" />
            <View style={{ flex: 1 }}>
              <Text role="caption" color="mutedForeground" numberOfLines={1}>
                {spaceLabel(memory.spaceName)}
              </Text>
            </View>
          </>
        )}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
        {/* Grey supporting text on both platforms (DR-15 iOS, DR-16 Android, `9b72fd09`). */}
        <Text role="callout" color="mutedForeground">
          {sourceCountLabel(memory.citations.length)}
        </Text>
        <Icon
          name="forward"
          size={ios ? 13 : 16}
          color={ios ? "subtle" : "mutedForeground"}
        />
      </View>
    </View>
  );
}

/**
 * One memory in Search: its text (struck through when a newer memory replaced
 * it, with what replaced it), who it belongs to, the chat and date it came
 * from, the Space it is shared in, and how many messages it cites. The whole
 * row opens its sources.
 */
export function MemoryResultRow(props: r<MemoryResultRowProps>) {
  const theme = useTheme();
  const { memory } = props;
  const replaced = memory.replacedBy !== null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={rowLabel(memory, props.now)}
      accessibilityHint="Shows the messages it comes from"
      onPress={() => props.onOpenSources(memory)}
      {...pressFeedback(
        theme,
        {
          paddingHorizontal: theme.space.lg,
          paddingTop: theme.space.md,
          paddingBottom: theme.space.xs,
          gap: theme.space.sm + 2,
        },
        { row: true },
      )}
    >
      <Text
        role="body"
        strike={replaced}
        color={replaced ? "mutedForeground" : "foreground"}
      >
        {memory.text}
      </Text>
      {replaced && <Replacement memory={memory} />}
      <Chips memory={memory} now={props.now} />
      <Footer memory={memory} />
    </Pressable>
  );
}
