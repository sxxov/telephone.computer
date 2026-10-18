import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { PillButton } from "../../../ui/components/PillButton";
import { pressFeedback } from "../../../ui/components/press";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";
import { slotStatusText, type SlotView } from "../../suggestions/slot";
import { BUBBLE_WIDTH } from "../bubbles";
import type { RepliedRow } from "../replied";
import { FadeOut } from "./FadeOut";
import { RepliedQuote } from "./RepliedQuote";

export type InlineGroupProps = {
  /** The message's own bubble, the top of the group. */
  bubble: ReactNode;
  replied: RepliedRow | null;
  view: SlotView;
  /** The first suggestion can be sent from its button: the chat sends from this app, and the composer holds nothing else. */
  canSend: boolean;
  /** Puts a suggestion's text in the composer; it never sends (C104). */
  onFill: (text: string) => void;
  /** Sends the first suggestion as a reply to the message: an explicit tap on its send button (C137). */
  onSend: (text: string) => void;
  /** Opens the reply sheet. */
  onMore: () => void;
  onRetry: () => void;
};

/** The suggestions sit 6 in from the group's edge, so their corners are concentric with it. */
const INSET = 6;
/** The send button's disc inside its touch target, as the composer's Send is drawn. */
const SEND_DISC = 32;
/** How much of the second suggestion shows before it fades out: about a line and a half. */
const FADED_HEIGHT = 40;

/** A suggestion's box: the same filled item for the first and the second. */
function useItemStyle() {
  const theme = useTheme();
  return {
    borderRadius: theme.radius.inlineCardInner,
    overflow: "hidden",
    backgroundColor: theme.tokens.accent,
  } as const;
}

/** The first suggestion's send button: the platform's send symbol on a filled disc, a full touch target. */
function SendButton(
  props: r<{ text: string; enabled: boolean; onSend: (text: string) => void }>,
) {
  const theme = useTheme();
  const { enabled } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Send this reply"
      accessibilityState={{ disabled: !enabled }}
      testID="suggestion-send"
      disabled={!enabled}
      onPress={() => props.onSend(props.text)}
      {...pressFeedback(
        theme,
        {
          width: theme.size.hit,
          height: theme.size.hit,
          alignItems: "center",
          justifyContent: "center",
        },
        { borderless: true },
      )}
    >
      <View
        style={{
          width: SEND_DISC,
          height: SEND_DISC,
          borderRadius: SEND_DISC / 2,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: enabled
            ? theme.tokens.primary
            : theme.tokens.disabled,
        }}
      >
        <Icon
          name="send"
          size={18}
          color={enabled ? "primaryForeground" : "subtle"}
        />
      </View>
    </Pressable>
  );
}

/** The first suggestion: its text fills the composer, its button sends it. */
function FirstItem(props: r<InlineGroupProps & { text: string }>) {
  const theme = useTheme();
  const item = useItemStyle();
  return (
    <View style={[item, { flexDirection: "row", alignItems: "center" }]}>
      <View style={{ flex: 1 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.text}
          accessibilityHint="Puts this reply in the message field"
          onPress={() => props.onFill(props.text)}
          {...pressFeedback(
            theme,
            {
              minHeight: theme.size.hit,
              justifyContent: "center",
              paddingLeft: theme.space.md,
              paddingVertical: 10,
            },
            { row: true },
          )}
        >
          <Text role="body" color="accentForeground" numberOfLines={3}>
            {props.text}
          </Text>
        </Pressable>
      </View>
      <SendButton
        text={props.text}
        enabled={props.canSend}
        onSend={props.onSend}
      />
    </View>
  );
}

/**
 * The second suggestion, the same item as the first, cut after about a line
 * and a half and fading out under a native gradient into the group's
 * surface: it says there is more, and opens the reply sheet.
 */
function FadedItem(props: r<{ text: string; onMore: () => void }>) {
  const theme = useTheme();
  const item = useItemStyle();
  return (
    <View style={[item, { maxHeight: FADED_HEIGHT }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Show more reply suggestions"
        accessibilityHint="Opens the reply sheet"
        onPress={props.onMore}
        {...pressFeedback(
          theme,
          {
            minHeight: FADED_HEIGHT,
            paddingHorizontal: theme.space.md,
            paddingVertical: 10,
          },
          { row: true },
        )}
      >
        <Text role="body" color="accentForeground" numberOfLines={3}>
          {props.text}
        </Text>
      </Pressable>
      <FadeOut to="bubbleIn" />
    </View>
  );
}

/** What stands in the first item's place while there are no suggestions: the state in words, and Try again. */
function Status(props: r<InlineGroupProps>) {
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
 * The inline group under a message that needs a reply (C137): one surface,
 * the incoming bubble's own, that holds the message and its suggestions as
 * items of the message list. A real reply comes first ("Daniel already
 * replied" with its quote); then the first suggestion, whose text fills the
 * composer and whose button sends it, and the second, the same item fading
 * out, which opens the reply sheet. No caption, no sparkle.
 */
export function InlineGroup(props: r<InlineGroupProps>) {
  const theme = useTheme();
  const { view } = props;
  const options =
    view.kind === "options"
      ? view.options.map((option: r<{ text: string }>) => option.text)
      : [];
  const [first, second] = options;
  return (
    <View
      testID="inline-suggestions"
      style={{
        width: BUBBLE_WIDTH,
        alignSelf: "flex-start",
        borderRadius: theme.radius.inlineCard,
        overflow: "hidden",
        backgroundColor: theme.tokens.bubbleIn,
      }}
    >
      {props.bubble}
      <View
        accessibilityLabel="Reply suggestions"
        style={{
          gap: theme.space.xs,
          paddingHorizontal: INSET,
          paddingBottom: INSET,
        }}
      >
        {props.replied !== null && (
          <View
            style={{
              paddingHorizontal: theme.space.sm,
              paddingBottom: theme.space.xs,
            }}
          >
            <RepliedQuote replied={props.replied} />
          </View>
        )}
        {first === undefined ? (
          view.kind === "neutral" ? null : (
            <Status {...props} />
          )
        ) : (
          <FirstItem {...props} text={first} />
        )}
        {second !== undefined && (
          <FadedItem text={second} onMore={props.onMore} />
        )}
      </View>
    </View>
  );
}
