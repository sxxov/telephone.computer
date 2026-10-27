import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { pressFeedback } from "../../primitives/press";
import { Button } from "../../controls/Button";
import { Icon } from "../../primitives/Icon";
import { Text } from "../../primitives/Text";
import { useTheme } from "../../theme/useTheme";

/** One suggestion of the reply sheet: its words, and what it came from under them (a sources chip or menu). */
export type SuggestionItem = { key: string; text: string; footer?: ReactNode };

import type { SuggestionStatus } from "./suggestionTypes";

export type SuggestionListProps = {
  items: readonly SuggestionItem[];
  /** Puts a suggestion in the message field; it never sends (C104). */
  onPick: (key: string) => void;
  /** Shown in the items' place while there are none. */
  status?: SuggestionStatus;
};

/** A row's fill: raised on the sheet's modal surface, lighter than it (§0 R-1), with the card's corners. */
function useRowFill() {
  const theme = useTheme();
  return {
    borderRadius: theme.radius.card,
    overflow: "hidden",
    backgroundColor: theme.color.surface.modal.raised,
  } as const;
}

/** One suggestion: a tap puts it in the message field, as the glyph at its end says. */
function SuggestionRow(
  props: r<{ item: SuggestionItem; onPick: (key: string) => void }>,
) {
  const theme = useTheme();
  const fill = useRowFill();
  const { item } = props;
  return (
    <View style={fill}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={item.text}
        accessibilityHint="Puts this reply in the message field"
        onPress={() => props.onPick(item.key)}
        {...pressFeedback(
          theme,
          {
            minHeight: theme.size.hit,
            flexDirection: "row",
            alignItems: "center",
            gap: theme.spacing[3],
            paddingHorizontal: theme.spacing[4],
            paddingVertical: theme.spacing[3],
          },
          { row: true },
        )}
      >
        <View style={{ flex: 1, gap: theme.spacing[1] }}>
          <Text textStyle="body">{item.text}</Text>
          {item.footer}
        </View>
        {/* The Fill arrow of the inline suggestion: its glyph size, weight and tone, not a lighter grey mark (AD3-1). */}
        <Icon name="insert" size="iconButtonSmall" />
      </Pressable>
    </View>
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
  if (props.items.length === 0 && props.status === undefined) return null;
  return (
    <View
      accessibilityLabel="Reply suggestions"
      style={{ gap: theme.spacing[2] }}
    >
      {props.items.length === 0 && props.status !== undefined ? (
        <StatusRow status={props.status} />
      ) : (
        props.items.map((item: r<SuggestionItem>) => (
          <SuggestionRow key={item.key} item={item} onPick={props.onPick} />
        ))
      )}
    </View>
  );
}
