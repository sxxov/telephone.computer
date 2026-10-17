import { Pressable, View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { PillButton } from "../../../ui/components/PillButton";
import { pressFeedback } from "../../../ui/components/press";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { slotStatusText, type SlotView } from "../../suggestions/slot";
import { BUBBLE_WIDTH } from "../bubbles";
import type { RepliedRow } from "../replied";
import { RepliedQuote } from "./RepliedQuote";

export type SuggestionCardProps = {
  replied: RepliedRow | null;
  view: SlotView;
  /** The first option is already in the composer. */
  picked: boolean;
  /** Where incoming bubbles start, so the card lines up with them. */
  indent: number;
  /** Puts an option's text in the composer; it never sends (C104). */
  onPick: (text: string) => void;
  /** Opens the reply sheet. */
  onMore: () => void;
  onRetry: () => void;
};

/** The card's rows are inset 6 from its edge. */
const INSET = 6;

/** "Daniel already replied", inset to the card's rows. */
function Replied(props: r<{ replied: RepliedRow }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: theme.space.sm,
        paddingBottom: theme.space.sm,
      }}
    >
      <RepliedQuote replied={props.replied} />
    </View>
  );
}

/** The first option: a tappable row that puts its text in the composer (Check once it is there). */
function FirstOption(props: r<SuggestionCardProps & { text: string }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        borderRadius: theme.radius.inlineCardInner,
        overflow: "hidden",
        backgroundColor: theme.tokens.accent,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.text}
        accessibilityHint="Puts this reply in the message field"
        onPress={() => props.onPick(props.text)}
        {...pressFeedback(
          theme,
          {
            minHeight: theme.size.hit,
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            paddingHorizontal: theme.space.md,
            paddingVertical: 10,
          },
          { row: true },
        )}
      >
        <View style={{ flex: 1 }}>
          <Text role="body" color="accentForeground">
            {props.text}
          </Text>
        </View>
        <Icon
          name={props.picked ? "check" : "insert"}
          size={18}
          color="primary"
        />
      </Pressable>
    </View>
  );
}

/** What stands in the first row while there are no options: the state in words, and Try again. */
function Status(props: r<SuggestionCardProps>) {
  const theme = useTheme();
  const retry = props.view.kind === "unavailable" && props.view.retry;
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        minHeight: theme.size.hit,
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space.md,
        paddingHorizontal: theme.space.md,
      }}
    >
      <View style={{ flex: 1 }}>
        <Text role="callout" color="mutedForeground">
          {slotStatusText(props.view)}
        </Text>
      </View>
      {retry && (
        <PillButton variant="text" label="Try again" onPress={props.onRetry} />
      )}
    </View>
  );
}

/**
 * The second option, as a quiet one-line row under the first: tapping it opens
 * the reply sheet. The row keeps its height whether or not there is a second
 * option, so options that arrive late or fewer never move the chat.
 */
function More(props: r<{ text: string | undefined; onMore: () => void }>) {
  const theme = useTheme();
  const box = { minHeight: theme.size.hit, marginTop: theme.space.xs };
  if (props.text === undefined) return <View style={box} />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Show more reply suggestions"
      onPress={props.onMore}
      {...pressFeedback(
        theme,
        {
          ...box,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.sm,
          paddingHorizontal: theme.space.md,
          borderRadius: theme.radius.inlineCardInner,
        },
        { row: true },
      )}
    >
      <View style={{ flex: 1 }}>
        <Text role="body" color="mutedForeground" numberOfLines={1}>
          {props.text}
        </Text>
      </View>
      <Icon name="forward" size={16} color="subtle" />
    </Pressable>
  );
}

/**
 * The inline suggestion card under a message that needs a reply, on the
 * incoming side at the bubbles' width. It is content in the timeline, so it
 * is an opaque card, with no glass and no fade over its rows. A real reply
 * comes first; then the "Suggested" caption, the first suggestion in full and
 * the second as a quiet line. Its geometry is the same in every state.
 */
export function SuggestionCard(props: r<SuggestionCardProps>) {
  const theme = useTheme();
  const { view } = props;
  if (view.kind === "neutral" && props.replied === null) return null;
  const options =
    view.kind === "options"
      ? view.options.map((option: r<{ text: string }>) => option.text)
      : [];
  const first = options[0];
  return (
    <View
      style={{
        alignSelf: "flex-start",
        width: BUBBLE_WIDTH,
        marginLeft: props.indent,
        borderRadius: theme.radius.inlineCard,
        backgroundColor: theme.tokens.card,
      }}
    >
      <View
        accessibilityLabel="Reply suggestions"
        style={{
          paddingTop: 10,
          paddingBottom: INSET,
          paddingHorizontal: INSET,
        }}
      >
        {props.replied !== null && <Replied replied={props.replied} />}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 6,
            paddingHorizontal: theme.space.sm,
            paddingBottom: theme.space.sm,
          }}
        >
          <Icon name="memory" size={14} color="primary" />
          <Text role="caption" color="mutedForeground">
            Suggested
          </Text>
        </View>
        {first === undefined ? (
          <Status {...props} />
        ) : (
          <FirstOption {...props} text={first} />
        )}
        <More text={options[1]} onMore={props.onMore} />
      </View>
    </View>
  );
}
