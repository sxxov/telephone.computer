import { useEffect, useState, type ReactNode } from "react";
import {
  Pressable,
  View,
  type LayoutChangeEvent,
  type ViewStyle,
} from "react-native";
import { CONVERSATION_SKELETON_AFTER_MS } from "../../../limits";
import { systemTimers, type Timers } from "../../../timers";
import { FadeOut } from "./parts/FadeOut";
import { Reveal } from "../../feedback/Reveal";
import { Shimmer } from "../../feedback/Shimmer";
import { Skeleton } from "../../feedback/Skeleton";
import { HIDDEN } from "../../primitives/a11y";
import { useGlyphBox } from "../../primitives/iconSize";
import { pressFeedback } from "../../primitives/press";
import { Button } from "../../controls/Button";
import { Icon } from "../../primitives/Icon";
import { Text } from "../../primitives/Text";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";
import { INSERT_GLYPH, type SuggestionStatus } from "./suggestionTypes";

const { group, bubble } = CONVERSATION;

/**
 * Whether a placeholder may draw yet: not until `CONVERSATION_SKELETON_AFTER_MS` after the row mounted (C146, T13). A read that
 * lands within it replaces an empty row, never shimmer lines that come and go in one frame.
 */
function useGrace(timers: Timers): boolean {
  const [over, setOver] = useState(false);
  useEffect(
    () => timers.after(CONVERSATION_SKELETON_AFTER_MS, () => setOver(true)),
    [timers],
  );
  return over;
}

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
  /**
   * The group came after its bubble was drawn: the card hugs the bubble's width and the slots take it, wrapping nothing wider, so the
   * bubble is never widened to the group's (N4). Left out, the card is the group's width.
   */
  fit?: boolean;
  /** The real reply ("Daniel already replied"), first; null when there is none. */
  replied: ReactNode;
  /** The first two suggestions' words; the second fades out. Both put their words in the field. */
  suggestions: readonly string[];
  /**
   * The suggestions are still being read or prepared (OWN-6): the two rows are drawn at their final size as
   * placeholders under one shimmer, and the words replace them in place. The group is the same height before and after.
   */
  loading?: boolean;
  /** In the first suggestion's place while there are none; null shows nothing there. */
  status: SuggestionStatus | null;
  /** Puts a suggestion's words in the message field; it never sends (C104). */
  onFill: (text: string) => void;
  /** The clock a placeholder's 100 ms grace runs on; tests pass one they move by hand. Left out: the system's. */
  timers?: Timers;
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

/** What a screen reader says a press on a suggestion does. */
const FILL_HINT = "Puts this reply in the message field";

/**
 * A row whose text is still on its way: its own shimmer region, mounted only while the placeholder is (the one clock they all read keeps
 * every row's band in step). For the first 100 ms the row is empty, at its own size: an answer that lands in that time shimmers never.
 */
function PendingRow(
  props: r<{
    frame: ViewStyle;
    lay: ViewStyle;
    seed: 0 | 1 | 2;
    timers: Timers;
  }>,
) {
  const graced = useGrace(props.timers);
  // The styles are the row's own, read here and never written: asserted to the native view's style type at the call (a deep-readonly style is not assignable to it).
  return (
    <Shimmer>
      <View {...HIDDEN} style={props.frame as ViewStyle}>
        <View style={props.lay as ViewStyle}>
          <View style={{ opacity: graced ? 1 : 0 }}>
            <Skeleton.Line textStyle="body" seed={props.seed} />
          </View>
        </View>
      </View>
    </Shimmer>
  );
}

/**
 * A suggestion, the same row for the first and the second (OWN-5): its words
 * on one line, truncated (the whole reply is in the field once tapped, and in
 * the sheet), the Insert glyph at its end, and the whole row one target that
 * puts the words in the message field; sending stays the composer's (C104).
 * `faded` dissolves the row into the group's surface under one native
 * gradient that starts at its words' top (`itemPadV` from the row's top: no
 * text size puts the words higher) and crosses them: readable at the top, the
 * group's own tone at the row's bottom (C137, UL-74; a start at a share of the
 * row's height fell below the words and the fade was nearly invisible). It adds
 * no height (the two rows are one height, AD3-7) and cuts no letter (it is a
 * gradient, AD0-84). The row's own shape clips one fade across its whole width,
 * and the glyph stands above it, solid: the fade ran short of the row's end on
 * Android and left a tab of the row's fill (OWN-5).
 *
 * `text` undefined is the row still arriving (OWN-6): its placeholder is the
 * row's own size (the same least height, padding and glyph slot), under the
 * group's shimmer, and the words replace it by `Reveal` in place, so the group
 * is the same height before and after.
 */
function Item(
  props: r<{
    text: string | undefined;
    last: boolean;
    faded: boolean;
    seed: 0 | 1 | 2;
    onFill: (text: string) => void;
    timers: Timers;
  }>,
) {
  const theme = useTheme();
  const item = useItemStyle(props.last, !props.faded);
  const glyph = useGlyphBox(INSERT_GLYPH.size);
  const { text } = props;
  // The glyph stands the page's trailing margin from the row's end, here and in the reply sheet's rows (one inset for the
  // glyph in every container, OWN-5, T15); the words end a gap before it, so the two rows' words never move for the glyph.
  const inset = theme.spacing[4];
  const frame = {
    minHeight: theme.size.hit,
    flexDirection: "row",
    alignItems: "center",
    // The words start the page's margin from the row's edge, as the sheet's rows do (16 at both ends); iOS's rows are concentric with the group and keep 12.
    paddingLeft: theme.platform === "ios" ? theme.spacing[3] : inset,
    paddingRight: inset + glyph + theme.spacing[3],
  } as const;
  const lay = { flex: 1, paddingVertical: group.itemPadV } as const;
  // The fade's box: from the words' top to the row's bottom, the whole width.
  const cover = {
    position: "absolute",
    top: group.itemPadV,
    left: 0,
    right: 0,
    bottom: 0,
  } as const;
  return (
    <View style={item}>
      <Reveal
        ready={text !== undefined}
        skeleton={
          <PendingRow
            frame={frame}
            lay={lay}
            seed={props.seed}
            timers={props.timers}
          />
        }
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={text ?? ""}
          accessibilityHint={FILL_HINT}
          onPress={() => props.onFill(text ?? "")}
          {...pressFeedback(theme, frame, { row: true })}
        >
          <View style={lay}>
            <Text textStyle="body" lines={1}>
              {text ?? ""}
            </Text>
          </View>
        </Pressable>
      </Reveal>
      {props.faded && (
        <View pointerEvents="none" style={cover}>
          <FadeOut />
        </View>
      )}
      {text !== undefined && (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            right: inset,
            justifyContent: "center",
          }}
        >
          <Icon {...INSERT_GLYPH} />
        </View>
      )}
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

/** The rows the group holds: two while it waits (their final size), else as many suggestions as it has. */
function rowsOf(
  props: r<Pick<InlineSuggestionsProps, "loading">>,
  hasSecond: boolean,
  hasFirst: boolean,
): number {
  if (props.loading === true || hasSecond) return 2;
  return hasFirst ? 1 : 0;
}

/** The bubble of a group that came to it: its measured width is what the slots take, so the card is never wider than the bubble. */
function FitBubble(
  props: r<{ onWidth: (width: number) => void; children: ReactNode }>,
) {
  return (
    <View
      style={{ alignSelf: "flex-start" }}
      onLayout={(event: r<LayoutChangeEvent>) =>
        props.onWidth(event.nativeEvent.layout.width)
      }
    >
      {props.children}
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
  const timers = props.timers ?? systemTimers;
  const [first, second] = props.suggestions;
  const rows = rowsOf(props, second !== undefined, first !== undefined);
  const spacing =
    theme.platform === "ios" ? theme.spacing[1] : theme.layout.segmentGap;
  // A group that came to a bubble already drawn takes that bubble's measured width for its slots, so the card is never wider than the bubble.
  const [fitted, setFitted] = useState<number | null>(null);
  const fit = props.fit === true;
  if (!props.shown)
    return <View style={{ maxWidth: bubble.share }}>{props.bubble}</View>;
  return (
    <View
      testID="inline-suggestions"
      style={{
        ...(props.fit === true
          ? { maxWidth: bubble.share }
          : { width: props.width ?? bubble.share }),
        alignSelf: "flex-start",
        borderRadius: theme.radius.inlineCard,
        overflow: "hidden",
        backgroundColor: theme.color.surface.conversation.bubble,
      }}
    >
      {fit ? (
        <FitBubble onWidth={setFitted}>{props.bubble}</FitBubble>
      ) : (
        props.bubble
      )}
      {fit && fitted === null ? null : (
        <View
          accessibilityLabel="Reply suggestions"
          style={{
            gap: spacing,
            paddingHorizontal: group.inset,
            paddingBottom: group.inset,
            // The bubble's own width: the slots never make the card wider than its bubble.
            ...(fit && fitted !== null ? { width: fitted } : {}),
          }}
        >
          {/* The real reply on the suggestions' edges: one inset for every child of the group (AD0-50). */}
          {props.replied !== null && (
            <View style={{ paddingBottom: theme.spacing[1] }}>
              {props.replied}
            </View>
          )}
          {rows === 0 ? (
            props.status === null ? null : (
              <Status status={props.status} />
            )
          ) : (
            <>
              <Item
                text={first}
                last={rows === 1}
                faded={false}
                seed={0}
                onFill={props.onFill}
                timers={timers}
              />
              {rows === 2 && (
                <Item
                  text={second}
                  last
                  faded
                  seed={1}
                  onFill={props.onFill}
                  timers={timers}
                />
              )}
            </>
          )}
        </View>
      )}
    </View>
  );
}
