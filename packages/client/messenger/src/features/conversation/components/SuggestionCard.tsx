import { Pressable, View } from "react-native";
import { GlassSurface } from "../../../ui/components/GlassSurface";
import { Icon } from "../../../ui/components/Icon";
import { PillButton } from "../../../ui/components/PillButton";
import { ScrollEdge } from "../../../ui/components/ScrollEdge";
import { Text } from "../../../ui/components/Text";
import { HIT_TARGET } from "../../../ui/theme/scale";
import { useTheme } from "../../../ui/theme/useTheme";
import type { SlotView } from "../../suggestions/slot";
import { BUBBLE_WIDTH } from "../bubbles";
import type { RepliedRow } from "../replied";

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
/** The faded second suggestion shows this much of itself. */
const FADED_HEIGHT = HIT_TARGET;

/** The first row's text in a state without options. */
function statusText(view: r<SlotView>): string {
  switch (view.kind) {
    case "loading":
      return "Reading suggestions…";
    case "generating":
      return "Preparing suggestions…";
    case "note":
    case "unavailable":
      return view.text;
    case "options":
    case "neutral":
      return "";
  }
}

/** "Daniel already replied", with the reply as a one-line quote under it. */
function Replied(props: r<{ replied: RepliedRow }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        paddingHorizontal: theme.space.sm,
        paddingBottom: theme.space.sm,
        gap: theme.space.xs,
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name="reply" size={16} color="tint" />
        <View style={{ flexShrink: 1 }}>
          <Text role="callout" strong numberOfLines={1}>
            {`${props.replied.name} already replied`}
          </Text>
        </View>
      </View>
      <View
        style={{
          flexDirection: "row",
          overflow: "hidden",
          borderRadius: theme.radius.bubbleTight + 2,
        }}
      >
        <View style={{ width: 3, backgroundColor: theme.colors.tint }} />
        <View
          style={{
            flex: 1,
            paddingHorizontal: theme.space.sm,
            paddingVertical: theme.space.xs,
            backgroundColor: theme.colors.tintContainer,
          }}
        >
          <Text role="caption" color="onTintContainer" numberOfLines={1}>
            {props.replied.text}
          </Text>
        </View>
      </View>
    </View>
  );
}

/** The first option: a tappable row that puts its text in the composer (Check once it is there). */
function FirstOption(props: r<SuggestionCardProps & { text: string }>) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.text}
      accessibilityHint="Puts this reply in the message field"
      onPress={() => props.onPick(props.text)}
      style={{
        minHeight: HIT_TARGET,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingHorizontal: theme.space.md,
        paddingVertical: 10,
        borderRadius: theme.radius.inlineCardInner,
        backgroundColor: theme.colors.tintContainer,
      }}
    >
      <View style={{ flex: 1 }}>
        <Text role="body" color="onTintContainer">
          {props.text}
        </Text>
      </View>
      <Icon name={props.picked ? "check" : "insert"} size={18} color="tint" />
    </Pressable>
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
        minHeight: HIT_TARGET,
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space.md,
        paddingHorizontal: theme.space.md,
      }}
    >
      <View style={{ flex: 1 }}>
        <Text role="callout" color="labelSecondary">
          {statusText(props.view)}
        </Text>
      </View>
      {retry && (
        <PillButton variant="text" label="Try again" onPress={props.onRetry} />
      )}
    </View>
  );
}

/**
 * The second option, partly visible under a fade: tapping it opens the reply
 * sheet. The row keeps its height whether or not there is a second option, so
 * options that arrive late or fewer never move the chat.
 */
function Faded(props: r<{ text: string | undefined; onMore: () => void }>) {
  const theme = useTheme();
  const top = theme.radius.inlineCardInner;
  const box = {
    height: FADED_HEIGHT,
    marginTop: theme.space.xs,
    overflow: "hidden" as const,
  };
  if (props.text === undefined) return <View style={box} />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Show more reply suggestions"
      onPress={props.onMore}
      style={[
        box,
        {
          paddingHorizontal: theme.space.md,
          paddingTop: 10,
          backgroundColor: theme.colors.tintContainer,
          borderTopLeftRadius: top,
          borderTopRightRadius: top,
        },
      ]}
    >
      <Text role="body" color="onTintContainer" numberOfLines={1}>
        {props.text}
      </Text>
      <ScrollEdge edge="bottom" height={FADED_HEIGHT} color="surfaceSheet" />
    </Pressable>
  );
}

/**
 * The inline suggestion card under a message that needs a reply, on the
 * incoming side at the bubbles' width. A real reply comes first; then the
 * "Suggested" caption, the first suggestion in full and the second fading
 * out. Its geometry is the same in every state.
 */
export function SuggestionCard(props: r<SuggestionCardProps>) {
  const theme = useTheme();
  const { view } = props;
  if (view.kind === "neutral" && props.replied === null) return null;
  const options = view.kind === "options" ? view.options : [];
  const first = options[0];
  return (
    <GlassSurface
      tone="sheet"
      radius={theme.radius.inlineCard}
      layout={{
        alignSelf: "flex-start",
        width: BUBBLE_WIDTH,
        marginLeft: props.indent,
      }}
    >
      <View
        accessibilityLabel="Reply suggestions"
        style={{ paddingTop: 10, paddingHorizontal: INSET }}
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
          <Icon name="memory" size={14} color="tint" />
          <Text role="caption" color="labelSecondary">
            Suggested
          </Text>
        </View>
        {first === undefined ? (
          <Status {...props} />
        ) : (
          <FirstOption {...props} text={first} />
        )}
        <Faded text={options[1]} onMore={props.onMore} />
      </View>
    </GlassSurface>
  );
}
