import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import Animated, {
  FadeIn,
  FadeOut,
  LayoutAnimationConfig,
  LinearTransition,
} from "react-native-reanimated";
import { pressFeedback } from "../../primitives/press";
import { Button } from "../../controls/Button";
import { Reveal } from "../../feedback/Reveal";
import { Shimmer } from "../../feedback/Shimmer";
import { Skeleton } from "../../feedback/Skeleton";
import { HIDDEN } from "../../primitives/a11y";
import { Icon } from "../../primitives/Icon";
import { useGlyphBox } from "../../primitives/iconSize";
import { Text } from "../../primitives/Text";
import { MOTION_ROLES, physics } from "../../theme/motion";
import { useTheme } from "../../theme/useTheme";

/** One suggestion of the reply sheet: its words, and what it came from under them (a sources chip or menu). */
type SuggestionItem = {
  key: string;
  text: string;
  footer?: ReactNode;
  /** The answer to the person's ask: it takes the row that held its placeholder while the ask was out (R3). */
  answer?: boolean;
};

import { rowLayer, useRowOrder } from "./rowOrder";
import { INSERT_GLYPH, type SuggestionStatus } from "./suggestionTypes";

/** The key of the answer's own row: the same row while an ask is out and once its answer is in, so the placeholder is replaced where it stands. */
const ANSWER_KEY = "answer";

export type SuggestionListProps = {
  items: readonly SuggestionItem[];
  /** Puts a suggestion in the message field; it never sends (C104). */
  onPick: (key: string) => void;
  /** Shown in the items' place while there are none. */
  status?: SuggestionStatus;
  /**
   * The suggestions are still being read or prepared (OWN-6): the sheet has its three rows from the first frame, each
   * suggestion in its place and every other row a placeholder at its final size under its own shimmer, so the sheet is the
   * same height before and after (it was one line, "Preparing suggestions…", then three rows). A sheet with the answer to Ask and
   * the Space's options still on their way is one row of three (R2).
   */
  loading?: boolean;
  /**
   * An ask is out (R3): the first row is the answer's place, a placeholder, and `items` (the Space's options, without the
   * answer) fill the rows after it, where they stand once the answer arrives. The sheet says so to a screen reader there
   * ("Asking…"), where it had a spinner line under the field.
   */
  asking?: boolean;
  /**
   * The sheet is going (it was told one commit before it is removed): its rows have no exit of their own then. A row's exit that
   * ran as the whole panel went played outside the panel, over the composer's field, for its fade (UL-71-PUSH-6 N2).
   */
  closing?: boolean;
};

/** How many rows the sheet lists (C104's common set is three): the placeholders stand for as many. */
const ROWS = 3;

/**
 * How the rows move (R3, T13): a row keeps its identity (the answer's is one key, a suggestion's its own), so when the ask
 * goes out and the answer's row comes in at the top, the options step down one slot on the spatial spring, never in one frame; the
 * row the sheet no longer lists fades out where it stands and the new one fades in, over the length of the loading convention's
 * cross-fade, after the step's first 80 ms. A leaving row draws under every row that stays (`rowOrder.ts`).
 */
const STEP = LinearTransition.springify()
  .stiffness(physics(MOTION_ROLES.spatial.default).stiffness)
  .damping(physics(MOTION_ROLES.spatial.default).damping)
  .mass(physics(MOTION_ROLES.spatial.default).mass);
/** A row that comes in waits for the step to clear its slot (the options need about 80 ms), as the answer's placeholder does (PUSH-1, PUSH-2). */
const ENTER_WAIT_MS = 80;
const ARRIVE = FadeIn.delay(ENTER_WAIT_MS).duration(
  MOTION_ROLES.loading.reveal,
);
const LEAVE = FadeOut.duration(MOTION_ROLES.loading.reveal);

/** A row's fill: the reply step of the conversation's ladder, as the inline rows (OWN-4, T14), with the card's corners. */
function useRowFill() {
  const theme = useTheme();
  return {
    borderRadius: theme.radius.card,
    overflow: "hidden",
    backgroundColor: theme.color.surface.conversation.reply,
  } as const;
}

/** A row's frame, the same for a suggestion and for its placeholder: nothing about the row's size depends on which it is. */
function useRowFrame() {
  const theme = useTheme();
  return {
    minHeight: theme.size.hit,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    paddingHorizontal: theme.spacing[4],
    paddingVertical: theme.spacing[3],
  } as const;
}

/** The answer's own place while an ask is out: a placeholder row that says so to a screen reader. */
function AskingRow() {
  return (
    <View
      accessible
      accessibilityLabel="Asking…"
      accessibilityLiveRegion="polite"
    >
      <RowPlaceholder />
    </View>
  );
}

/** One suggestion: a tap puts it in the message field, as the glyph at its end says. */
function SuggestionRow(
  props: r<{ item: SuggestionItem; onPick: (key: string) => void }>,
) {
  const theme = useTheme();
  const frame = useRowFrame();
  const { item } = props;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={item.text}
      accessibilityHint="Puts this reply in the message field"
      onPress={() => props.onPick(item.key)}
      {...pressFeedback(theme, frame, { row: true })}
    >
      <View style={{ flex: 1, gap: theme.spacing[1] }}>
        <Text textStyle="body">{item.text}</Text>
        {item.footer}
      </View>
      {/* The Insert glyph of the inline suggestions, at the same size and tone (OWN-5). */}
      <Icon {...INSERT_GLYPH} />
    </Pressable>
  );
}

/**
 * A suggestion still arriving: one line of words (about 70 % of the room) at the body's line height in the row's own frame,
 * and the Insert glyph's place kept (the glyph is the row's size, in its box, so the placeholder reserves it), in its own
 * shimmer region that lives only as long as the placeholder. Most suggestions are one line, so the row is the one-line row's
 * height and the sheet does not shrink as they arrive; one that wraps grows its row (UL-71-OWN6-part8-1, R2).
 */
function RowPlaceholder() {
  const frame = useRowFrame();
  const glyph = useGlyphBox(INSERT_GLYPH.size);
  return (
    <Shimmer>
      <View {...HIDDEN} style={frame}>
        <View style={{ flex: 1 }}>
          <Skeleton.Line textStyle="body" width="70%" />
        </View>
        <View style={{ width: glyph }} />
      </View>
    </Shimmer>
  );
}

/** The state in words in the items' place, with its retry. */
function StatusRow(props: r<{ status: SuggestionStatus }>) {
  const theme = useTheme();
  const fill = useRowFill();
  const { retry } = props.status;
  return (
    <View
      accessibilityLiveRegion="polite"
      style={[
        fill,
        {
          minHeight: theme.size.hit,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.spacing[3],
          paddingHorizontal: theme.spacing[4],
          paddingVertical: theme.spacing[2],
        },
      ]}
    >
      <View style={{ flex: 1 }}>
        <Text textStyle="supporting" tone="secondary">
          {props.status.text}
        </Text>
      </View>
      {retry !== undefined && (
        <Button
          label={retry.label}
          emphasis="tertiary"
          size="small"
          onPress={retry.onPress}
        />
      )}
    </View>
  );
}

/** The key of the row at this index: the answer's own, a suggestion's, or a placeholder's by its slot. */
function rowKey(
  index: number,
  first: number,
  items: readonly SuggestionItem[],
): string {
  if (index < first) return ANSWER_KEY;
  const item = items[index - first];
  if (item?.answer === true) return ANSWER_KEY;
  return item?.key ?? `wait-${String(index)}`;
}

/**
 * The reply sheet's suggestions (ui.md 3.4): each a row raised on the
 * sheet's surface with the "into the input" glyph at its end (the Fill
 * arrow's own glyph, as the inline suggestion draws it), and the memory
 * line under its words; a tap fills the message field. While there are none,
 * the state in words takes their place.
 */
export function SuggestionList(props: r<SuggestionListProps>) {
  const theme = useTheme();
  const fill = useRowFill();
  const asking = props.asking === true;
  const loading = props.loading === true;
  // While it waits the list has the rows it will have; each is replaced in place by its suggestion. The answer's row (an ask is out) comes first.
  const first = asking ? 1 : 0;
  const count = loading ? ROWS : props.items.length + first;
  const keys = Array.from({ length: count }, (_, index: number) =>
    rowKey(index, first, props.items),
  );
  const order = useRowOrder(keys);
  if (
    props.items.length === 0 &&
    props.status === undefined &&
    !loading &&
    !asking
  )
    return null;
  return (
    <View
      accessibilityLabel="Reply suggestions"
      style={{ gap: theme.spacing[2] }}
    >
      {count === 0 && props.status !== undefined ? (
        <StatusRow status={props.status} />
      ) : (
        // The sheet's opening draws its rows whole (entering is skipped on the first mount); a change after it moves, fades in and fades out its rows.
        <LayoutAnimationConfig skipEntering>
          {keys.map((key: string, index: number) => {
            const answer = index < first;
            const item = answer ? undefined : props.items[index - first];
            // Rows keep their identity, so an answer or a suggestion that arrives cross-fades in the row that held its placeholder.
            return (
              <Animated.View
                key={key}
                // A row that is leaving draws under every row that stays, whichever slot it is in (UL-71-PUSH-2).
                style={{ zIndex: rowLayer(order, key, index) }}
                layout={STEP}
                entering={ARRIVE}
                {...(props.closing === true ? {} : { exiting: LEAVE })}
              >
                <View style={fill}>
                  <Reveal
                    ready={item !== undefined}
                    skeleton={answer ? <AskingRow /> : <RowPlaceholder />}
                  >
                    {item === undefined ? null : (
                      <SuggestionRow item={item} onPick={props.onPick} />
                    )}
                  </Reveal>
                </View>
              </Animated.View>
            );
          })}
        </LayoutAnimationConfig>
      )}
    </View>
  );
}
