import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { FadeOut } from "./parts/FadeOut";
import { pressFeedback } from "../../primitives/press";
import { Button } from "../../controls/Button";
import { IconButton } from "../../controls/IconButton";
import { Icon } from "../../primitives/Icon";
import { Text } from "../../primitives/Text";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";
import type { SuggestionStatus } from "./suggestionTypes";

const { group, bubble } = CONVERSATION;

export type InlineSuggestionsProps = {
  /** The message's own bubble, the top of the group. */
  bubble: ReactNode;
  /**
   * The group shows. While the reply sheet is up for the message, or there is
   * nothing to show, the bubble stands alone at a bubble's width.
   */
  shown: boolean;
  /**
   * The group's width in points, where its bubble is drawn inside a native view that sizes to its content (iOS's
   * context menu host): the bubble at its top is given the same width (`Bubble`'s `width`), so its time ends on the
   * cards' edge. Left out, the group is its share of the row and the bubble fills it.
   */
  width?: number;
  /** The real reply ("Daniel already replied"), first; null when there is none. */
  replied: ReactNode;
  /** The first two suggestions' words; the second fades out. */
  suggestions: readonly string[];
  /** In the first suggestion's place while there are none; null shows nothing there. */
  status: SuggestionStatus | null;
  /** Puts a suggestion's words in the message field; it never sends (C104). */
  onFill: (text: string) => void;
  /** Opens the reply sheet: the faded second suggestion. */
  onMore: () => void;
  /** What a screen reader says the faded suggestion does: "Show more reply suggestions". */
  moreLabel: string;
};

/**
 * A suggestion's box: the same quiet fill for the first and the second. iOS:
 * each item rounded concentric with the group. Android: the two are segments
 * of one M3 Expressive list, concentric with the group at its outside and
 * extra small where they meet.
 */
function useItemStyle(last: boolean, first = true) {
  const theme = useTheme();
  const outer = theme.radius.inlineCardInner;
  const fill = {
    overflow: "hidden",
    backgroundColor: theme.color.surface.screen.inset,
  } as const;
  if (theme.platform === "ios")
    return { ...fill, borderRadius: outer } as const;
  const top = first ? outer : theme.radius.inlineCardJoined;
  const bottom = last ? outer : theme.radius.inlineCardJoined;
  return {
    ...fill,
    borderTopLeftRadius: top,
    borderTopRightRadius: top,
    borderBottomLeftRadius: bottom,
    borderBottomRightRadius: bottom,
  } as const;
}

/**
 * The place at an item's end where its glyph stands: the Fill button's whole
 * touch target, for both items, so the Fill arrow and the chevron below it are
 * centred on one column, and the text never moves when the arrow's native view
 * arrives (AD3-7).
 */
function useGlyphSlot() {
  const theme = useTheme();
  return {
    width: theme.size.hit,
    height: theme.size.hit,
    alignItems: "center",
    justifyContent: "center",
  } as const;
}

/** What a screen reader says a press on the first suggestion, or its button, does. */
const FILL_HINT = "Puts this reply in the message field";

/**
 * The first suggestion: its words, and at its end the quiet "into the input"
 * button (R3-27: a filled secondary IconButton, not the accent, not Send).
 * Both put the suggestion in the message field; sending stays the composer's.
 */
function FirstItem(
  props: r<{ text: string; last: boolean; onFill: (text: string) => void }>,
) {
  const theme = useTheme();
  const item = useItemStyle(props.last);
  const slot = useGlyphSlot();
  return (
    <View style={[item, { flexDirection: "row", alignItems: "center" }]}>
      <View style={{ flex: 1 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.text}
          accessibilityHint={FILL_HINT}
          onPress={() => props.onFill(props.text)}
          {...pressFeedback(
            theme,
            {
              minHeight: theme.size.hit,
              justifyContent: "center",
              paddingLeft: theme.spacing[3],
              paddingVertical: group.itemPadV,
            },
            { row: true },
          )}
        >
          <Text textStyle="body" lines={3}>
            {props.text}
          </Text>
        </Pressable>
      </View>
      <View style={slot}>
        <IconButton
          icon="insert"
          emphasis="secondary"
          size="small"
          accessibilityLabel="Put in the message field"
          onPress={() => props.onFill(props.text)}
        />
      </View>
    </View>
  );
}

/**
 * The second suggestion, the same item as the first (C137, AD3-7): its whole
 * first line in the text's own tone at the solid row's height and padding,
 * its lower part dissolving into the group's surface under a native
 * gradient that starts below the words, at whatever text size (a fixed cut
 * sliced through its letters, AD0-84; a taller row to make room for the fade
 * made the two items two heights). It says there is more, and opens the reply
 * sheet; the chevron up at its end is the strip's own, the mark of "brings the
 * sheet up", so the row reads as a control and not as a dead, disabled line
 * (AD1-14). It is the size and tone of the Fill arrow's glyph in the row
 * above, centred in that button's whole touch target, so the two glyphs share
 * one column (AD2-5, AD3-7).
 */
function FadedItem(
  props: r<{ text: string; label: string; onMore: () => void }>,
) {
  const theme = useTheme();
  const item = useItemStyle(true, false);
  const slot = useGlyphSlot();
  return (
    <View style={item}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.label}
        accessibilityHint="Opens the reply sheet"
        onPress={props.onMore}
        {...pressFeedback(
          theme,
          {
            minHeight: theme.size.hit,
            flexDirection: "row",
            alignItems: "center",
            paddingLeft: theme.spacing[3],
          },
          { row: true },
        )}
      >
        <View style={{ flex: 1, paddingVertical: group.itemPadV }}>
          <Text textStyle="body" lines={1}>
            {props.text}
          </Text>
        </View>
        <View style={slot}>
          <Icon name="up" size="iconButtonSmall" />
        </View>
      </Pressable>
      <FadeOut from={group.fadeFrom} />
    </View>
  );
}

/**
 * What stands in the first item's place while there are no suggestions: the
 * state in words, on the message's own text edge, and its retry. The retry
 * shares the line while both fit and otherwise takes the next one, at its
 * end, so the words are never squeezed into a column (AD0-84).
 */
function Status(props: r<{ status: SuggestionStatus }>) {
  const theme = useTheme();
  const { retry } = props.status;
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        minHeight: theme.size.hit,
        flexDirection: "row",
        flexWrap: "wrap",
        alignItems: "center",
        columnGap: theme.spacing[3],
        paddingLeft: bubble.padH - group.inset,
      }}
    >
      <View style={{ flexShrink: 1, paddingVertical: theme.spacing[2] }}>
        <Text textStyle="supporting" tone="secondary">
          {props.status.text}
        </Text>
      </View>
      {retry !== undefined && (
        <View style={{ marginLeft: "auto" }}>
          <Button
            label={retry.label}
            emphasis="tertiary"
            size="small"
            onPress={retry.onPress}
          />
        </View>
      )}
    </View>
  );
}

/**
 * The inline group under a message that needs a reply (C137, ui.md 3.2): one
 * surface, the incoming bubble's own raised tone, that holds the message and
 * its suggestions as items of the message list. A real reply comes first;
 * then the first suggestion, whose words and quiet "into the input" button
 * fill the message field, and the second, the same item fading out, which
 * opens the reply sheet. No caption, no sparkle.
 */
export function InlineSuggestions(props: r<InlineSuggestionsProps>) {
  const theme = useTheme();
  const [first, second] = props.suggestions;
  if (!props.shown)
    return <View style={{ maxWidth: bubble.share }}>{props.bubble}</View>;
  return (
    <View
      testID="inline-suggestions"
      style={{
        width: props.width ?? bubble.share,
        alignSelf: "flex-start",
        borderRadius: theme.radius.inlineCard,
        overflow: "hidden",
        backgroundColor: theme.color.surface.screen.raised,
      }}
    >
      {props.bubble}
      <View
        accessibilityLabel="Reply suggestions"
        style={{
          gap:
            theme.platform === "ios"
              ? theme.spacing[1]
              : theme.layout.segmentGap,
          paddingHorizontal: group.inset,
          paddingBottom: group.inset,
        }}
      >
        {/* The real reply on the suggestions' edges: one inset for every child of the group (AD0-50). */}
        {props.replied !== null && (
          <View style={{ paddingBottom: theme.spacing[1] }}>
            {props.replied}
          </View>
        )}
        {first === undefined ? (
          props.status === null ? null : (
            <Status status={props.status} />
          )
        ) : (
          <FirstItem
            text={first}
            last={second === undefined}
            onFill={props.onFill}
          />
        )}
        {second !== undefined && (
          <FadedItem
            text={second}
            label={props.moreLabel}
            onMore={props.onMore}
          />
        )}
      </View>
    </View>
  );
}
