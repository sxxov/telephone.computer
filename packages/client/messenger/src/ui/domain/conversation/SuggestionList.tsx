import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { pressFeedback } from "../../primitives/press";
import { Button } from "../../controls/Button";
import { Reveal } from "../../feedback/Reveal";
import { Shimmer } from "../../feedback/Shimmer";
import { Skeleton } from "../../feedback/Skeleton";
import { HIDDEN } from "../../primitives/a11y";
import { Icon } from "../../primitives/Icon";
import { useGlyphBox } from "../../primitives/iconSize";
import { Text } from "../../primitives/Text";
import { useTheme } from "../../theme/useTheme";

/** One suggestion of the reply sheet: its words, and what it came from under them (a sources chip or menu). */
type SuggestionItem = { key: string; text: string; footer?: ReactNode };

import { INSERT_GLYPH, type SuggestionStatus } from "./suggestionTypes";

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
};

/** How many rows the sheet lists (C104's common set is three): the placeholders stand for as many. */
const ROWS = 3;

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
  if (
    props.items.length === 0 &&
    props.status === undefined &&
    !loading &&
    !asking
  )
    return null;
  // While it waits the list has the rows it will have; each is replaced in place by its suggestion. The answer's row (an ask is out) comes first.
  const first = asking ? 1 : 0;
  const count = loading ? ROWS : props.items.length + first;
  return (
    <View
      accessibilityLabel="Reply suggestions"
      style={{ gap: theme.spacing[2] }}
    >
      {count === 0 && props.status !== undefined ? (
        <StatusRow status={props.status} />
      ) : (
        Array.from({ length: count }, (_, index: number) => {
          const item = index < first ? undefined : props.items[index - first];
          // Rows keep their places, so an answer or a suggestion that arrives cross-fades in the row that held its placeholder.
          return (
            <View key={`row-${String(index)}`} style={fill}>
              <Reveal
                ready={item !== undefined}
                skeleton={index < first ? <AskingRow /> : <RowPlaceholder />}
              >
                {item === undefined ? null : (
                  <SuggestionRow item={item} onPick={props.onPick} />
                )}
              </Reveal>
            </View>
          );
        })
      )}
    </View>
  );
}
