import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { PillButton } from "../../../ui/components/PillButton";
import { pressFeedback } from "../../../ui/components/press";
import { SectionHeader } from "../../../ui/components/SectionHeader";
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
import type { RepliedRow } from "../replied";
import { RepliedQuote } from "./RepliedQuote";
import { SourcesChip } from "./SourcesChip";
import { SourcesMenu } from "./SourcesMenu";

export type ReplySheetContentProps = {
  /** The real reply to the message, shown first; null when there is none. */
  replied: RepliedRow | null;
  view: SlotView;
  /** The refine row, drawn after the suggestions. */
  refine: ReactNode;
  /**
   * Only the refine row: the person is typing its prompt with the keyboard
   * up, which leaves room for little else.
   */
  compact: boolean;
  /** Puts a suggestion's text in the composer and closes the sheet; it never sends (C104). */
  onPick: (text: string) => void;
  /** Opens the sources of the one memory a suggestion came from. */
  onOpenSource: (source: r<SuggestionSource>) => void;
  onRetry: () => void;
};

/**
 * The memories a suggestion came from, as the chip with the Memory symbol.
 * When it came from exactly one, the chip opens that memory's sources; when it
 * came from several, it opens the platform's menu of the ones that are known,
 * each of which opens its sources. The model does not name the memories an
 * option drew on, so a count with no memory known is only a count.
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

/** One suggestion on a filled row: tapping it fills the composer. */
function OptionRow(
  props: r<{
    option: SuggestionOption;
    onPick: (text: string) => void;
    onOpenSource: (source: r<SuggestionSource>) => void;
  }>,
) {
  const theme = useTheme();
  const { option } = props;
  return (
    <FilledRow>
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
        <Icon name="insert" size={18} color="primary" />
      </Pressable>
    </FilledRow>
  );
}

/**
 * What stands in for the suggestions while there are none: the state in
 * words (reading, preparing, or why there are none and how long it took), and
 * the platform's text button to ask again when asking again can help.
 */
function Status(props: r<{ view: SlotView; onRetry: () => void }>) {
  const theme = useTheme();
  const retry = props.view.kind === "unavailable" && props.view.retry;
  return (
    <FilledRow>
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
            label="Try again"
            onPress={props.onRetry}
          />
        )}
      </View>
    </FilledRow>
  );
}

function Suggestions(props: r<ReplySheetContentProps>) {
  const theme = useTheme();
  const { view } = props;
  // A reply kind a newer API added: nothing to show, nothing wrong.
  if (view.kind === "neutral") return null;
  return (
    <>
      <SectionHeader
        title="Suggested replies"
        icon="memory"
        layout={{
          marginTop: props.replied === null ? 0 : theme.space.lg,
        }}
      />
      <View style={{ gap: theme.space.sm }}>
        {view.kind === "options" ? (
          view.options.map((option: SuggestionOption, index: number) => (
            <OptionRow
              key={`${String(index)}:${option.text}`}
              option={option}
              onPick={props.onPick}
              onOpenSource={props.onOpenSource}
            />
          ))
        ) : (
          <Status view={view} onRetry={props.onRetry} />
        )}
      </View>
    </>
  );
}

/**
 * What the reply sheet holds, top to bottom: the real reply when there is one
 * ("<Name> already replied"), the suggested replies, and the refine row. No
 * option sends anything; each fills the composer. While the refine prompt is
 * typed with the keyboard up, it is the refine row alone.
 */
export function ReplySheetContent(props: r<ReplySheetContentProps>) {
  const theme = useTheme();
  const full = !props.compact;
  // The refine row keeps its place in the tree whether or not the rest shows, so it is not drawn anew (and its text kept) as the keyboard comes and goes.
  return (
    <View accessibilityLabel="Reply suggestions">
      {full && props.replied !== null && (
        <FilledRow>
          <View style={{ padding: theme.space.md }}>
            <RepliedQuote replied={props.replied} />
          </View>
        </FilledRow>
      )}
      {full && <Suggestions {...props} />}
      <View style={{ marginTop: full ? theme.space.sm : 0 }}>
        {props.refine}
      </View>
    </View>
  );
}
