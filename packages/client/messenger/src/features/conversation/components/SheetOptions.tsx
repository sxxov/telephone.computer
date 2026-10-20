import { Pressable, View } from "react-native";
import type { ReactNode } from "react";
import { Icon } from "../../../ui/components/Icon";
import {
  ListSegment,
  type Placement,
} from "../../../ui/components/ListSegment";
import { PillButton } from "../../../ui/components/PillButton";
import { pressFeedback } from "../../../ui/components/press";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { FilledRow } from "../../suggestions/components/FilledRow";
import type {
  SuggestionOption,
  SuggestionSource,
} from "../../suggestions/requests";
import {
  slotStatusText,
  sourcesText,
  type SlotView,
} from "../../suggestions/slot";
import { SourcesChip } from "./SourcesChip";
import { sheetOptions } from "../sheet-options";
import { SourcesMenu } from "./SourcesMenu";
import { TRY_AGAIN } from "../../../lib/copy";

/**
 * The memories a suggestion came from, as the chip with the Memory symbol.
 * When it came from exactly one, the chip opens that memory's sources; when it
 * came from several, it opens the platform's menu of the ones that are known.
 * The model does not name the memories an option drew on, so a count with no
 * memory known is only a count.
 */
function Sources(
  props: r<{
    sources: SuggestionOption["sources"];
    onOpenSource: (source: r<SuggestionSource>) => void;
  }>,
) {
  const caption = sourcesText(props.sources.total);
  if (caption === null) return null;
  const known = props.sources.memories;
  const [only] = known;
  if (props.sources.total === 1 && only !== undefined)
    return (
      <SourcesChip caption={caption} onOpen={() => props.onOpenSource(only)} />
    );
  if (props.sources.total > 1 && known.length > 0)
    return (
      <SourcesMenu
        caption={caption}
        sources={known}
        onOpen={props.onOpenSource}
      />
    );
  return <SourcesChip caption={caption} onOpen={null} />;
}

/**
 * A row of the sheet's suggestions. iOS: a filled row of its own. Android: a
 * segment of one M3 Expressive list group, the large outer and extra small
 * inner corners and 2 dp between (ui.md 1.10), inside the sheet's padding.
 */
function OptionFrame(props: r<Placement & { children: ReactNode }>) {
  if (useTheme().platform === "ios")
    return <FilledRow>{props.children}</FilledRow>;
  return (
    <ListSegment first={props.first} last={props.last} divider="none" bleed>
      {props.children}
    </ListSegment>
  );
}

/**
 * One suggestion: tapping it fills the composer. iOS ends it with the insert
 * glyph; on Android it is a plain list item, its words alone.
 */
function OptionRow(
  props: r<
    Placement & {
      option: SuggestionOption;
      onPick: (text: string) => void;
      onOpenSource: (source: r<SuggestionSource>) => void;
    }
  >,
) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  const { option } = props;
  return (
    <OptionFrame first={props.first} last={props.last}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={option.text}
        accessibilityHint="Puts this reply in the message field"
        onPress={() => props.onPick(option.text)}
        {...pressFeedback(
          theme,
          {
            minHeight: theme.size.hit,
            flexDirection: "row",
            alignItems: "center",
            gap: theme.space.md,
            paddingHorizontal: theme.space.lg,
            paddingVertical: theme.space.md,
          },
          { row: true },
        )}
      >
        <View style={{ flex: 1 }}>
          <Text role="body">{option.text}</Text>
          <Sources sources={option.sources} onOpenSource={props.onOpenSource} />
        </View>
        {ios && <Icon name="insert" size={18} color="primary" />}
      </Pressable>
    </OptionFrame>
  );
}

/** What stands in for the suggestions while there are none: the state in words, and Try again when it can help. */
function Status(props: r<{ view: SlotView; onRetry: () => void }>) {
  const theme = useTheme();
  const retry = props.view.kind === "unavailable" && props.view.retry;
  return (
    <OptionFrame first last>
      <View
        accessibilityLiveRegion="polite"
        style={{
          minHeight: theme.size.hit,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.md,
          paddingHorizontal: theme.space.lg,
          paddingVertical: theme.space.sm,
        }}
      >
        <View style={{ flex: 1 }}>
          <Text role="callout" color="mutedForeground">
            {slotStatusText(props.view)}
          </Text>
        </View>
        {retry && (
          <PillButton
            variant="text"
            label={TRY_AGAIN}
            onPress={props.onRetry}
          />
        )}
      </View>
    </OptionFrame>
  );
}

export type SheetOptionsProps = {
  /** The answer to the person's ask; null when there is none. */
  answer: string | null;
  view: SlotView;
  /** Puts a suggestion's text in the composer; it never sends (C104). */
  onPick: (text: string) => void;
  onOpenSource: (source: r<SuggestionSource>) => void;
  onRetry: () => void;
};

/** The sheet's three suggestions, or the slot's state in words while it has none and nothing was asked. */
export function SheetOptions(props: r<SheetOptionsProps>) {
  const theme = useTheme();
  const options = sheetOptions(props.answer, props.view);
  // A reply kind a newer API added, and nothing asked: nothing to show, nothing wrong.
  if (options.length === 0 && props.view.kind === "neutral") return null;
  return (
    <View
      accessibilityLabel="Reply suggestions"
      // Android's segments set their own 2 dp apart.
      style={{ gap: theme.platform === "ios" ? theme.space.sm : 0 }}
    >
      {options.length === 0 ? (
        <Status view={props.view} onRetry={props.onRetry} />
      ) : (
        options.map((option: SuggestionOption, index: number) => (
          <OptionRow
            key={`${String(index)}:${option.text}`}
            first={index === 0}
            last={index === options.length - 1}
            option={option}
            onPick={props.onPick}
            onOpenSource={props.onOpenSource}
          />
        ))
      )}
    </View>
  );
}
