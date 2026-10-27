import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { FadeOut } from "./parts/FadeOut";
import { pressFeedback } from "../../primitives/press";
import { Button } from "../../controls/Button";
import { Icon } from "../../primitives/Icon";
import { Text } from "../../primitives/Text";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";
import { INSERT_GLYPH, type SuggestionStatus } from "./suggestionTypes";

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
  /** The first two suggestions' words; the second fades out. Both put their words in the field. */
  suggestions: readonly string[];
  /** In the first suggestion's place while there are none; null shows nothing there. */
  status: SuggestionStatus | null;
  /** Puts a suggestion's words in the message field; it never sends (C104). */
  onFill: (text: string) => void;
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
    // The reply step of the conversation's ladder: the lightest in both looks (OWN-4, T14), never the inset role, which flips direction.
    backgroundColor: theme.color.surface.conversation.reply,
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
 * The place at an item's end where its glyph stands: the touch target's width,
 * for both items, so the Insert glyphs of the two rows are centred on one
 * column and the text never moves (AD3-7).
 */
function useGlyphSlot() {
  const theme = useTheme();
  return {
    width: theme.size.hit,
    alignSelf: "stretch",
    alignItems: "center",
    justifyContent: "center",
  } as const;
}

/** What a screen reader says a press on a suggestion does. */
const FILL_HINT = "Puts this reply in the message field";

/**
 * A suggestion, the same row for the first and the second (OWN-5): its words
 * on one line, truncated (the whole reply is in the field once tapped, and in
 * the sheet), the Insert glyph at its end, and the whole row one target that
 * puts the words in the message field; sending stays the composer's (C104).
 * `faded` dissolves the row's lower part into the group's surface under a
 * native gradient that starts below the words, at whatever text size (a fixed
 * cut sliced through its letters, AD0-84; a taller row made the two rows two
 * heights), with the glyph above the fade, solid.
 */
function Item(
  props: r<{
    text: string;
    last: boolean;
    faded: boolean;
    onFill: (text: string) => void;
  }>,
) {
  const theme = useTheme();
  const item = useItemStyle(props.last, !props.faded);
  const slot = useGlyphSlot();
  const fadeBox = {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "transparent",
  } as const;
  return (
    <View style={item}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.text}
        accessibilityHint={FILL_HINT}
        onPress={() => props.onFill(props.text)}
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
        {props.faded && (
          // Cropped to the row's own corners: the gradient's rectangle left a square notch at the row's lower corner.
          <View pointerEvents="none" style={[item, fadeBox]}>
            <FadeOut from={group.fadeFrom} />
          </View>
        )}
        <View style={slot}>
          <Icon {...INSERT_GLYPH} />
        </View>
      </Pressable>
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
 * then the first suggestion, whose row fills the message field, and the
 * second, the same row fading out, which does the same: the route to every option is the strip's Expand once a
 * suggestion is in the field (OWN-5). No caption, no sparkle.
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
        backgroundColor: theme.color.surface.conversation.bubble,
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
          <Item
            text={first}
            last={second === undefined}
            faded={false}
            onFill={props.onFill}
          />
        )}
        {second !== undefined && (
          <Item text={second} last faded onFill={props.onFill} />
        )}
      </View>
    </View>
  );
}
