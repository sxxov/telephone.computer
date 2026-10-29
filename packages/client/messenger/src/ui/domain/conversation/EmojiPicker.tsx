import { FlashList } from "@shopify/flash-list";
import { useState } from "react";
import { useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { SearchField } from "../../fields/SearchField";
import { Sheet, useSheetRoom } from "../../overlays/Sheet";
import { Text } from "../../primitives/Text";
import { Touchable } from "../../primitives/Touchable";
import { screenMargin } from "../../theme/layout";
import { useTheme } from "../../theme/useTheme";
import { EMOJI_SECTIONS } from "./emojiSet";
import { emojiLines, pastedEmoji, type EmojiLine } from "./emojiText";

export type EmojiPickerProps = {
  open: boolean;
  onDismiss: () => void;
  /** An emoji was chosen: from the list, or typed or pasted. */
  onPick: (emoji: string) => void;
  /** The sheet's heading. */
  title: string;
  /** The field's hint: it takes any emoji, whole (skin tones, flags and sequences the list leaves out). */
  fieldHint: string;
};

/** How many emoji a row of the list holds. */
const COLUMNS = 7;
/** The share of the window's height the list takes where the sheet's own room is not known (iOS sizes its sheet itself). */
const LIST_SHARE = 0.8;

const LINES = emojiLines(EMOJI_SECTIONS, COLUMNS);

/** A row of the list: a section's title, or a line of emoji, each one a touch target. */
function Line(props: r<{ line: EmojiLine; onPick: (emoji: string) => void }>) {
  const theme = useTheme();
  const { line } = props;
  if (line.kind === "title")
    return (
      <View
        style={{
          paddingTop: theme.spacing[3],
          paddingBottom: theme.spacing[1],
        }}
      >
        <Text textStyle="caption" strong tone="secondary" heading>
          {line.text}
        </Text>
      </View>
    );
  return (
    <View style={{ flexDirection: "row" }}>
      {line.emoji.map((emoji: string) => (
        <View key={emoji} style={{ flex: 1 }}>
          <Touchable
            accessibilityLabel={`React with ${emoji}`}
            onPress={() => props.onPick(emoji)}
          >
            <View
              style={{
                height: theme.size.hit,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text textStyle="heading">{emoji}</Text>
            </View>
          </Touchable>
        </View>
      ))}
    </View>
  );
}

/**
 * The kit's search field under the title, with the magnifier, which takes any emoji the list does not hold (a skin tone, a flag, a
 * sequence): typed with the system's emoji keyboard or pasted. Once it holds an emoji, a row under it reacts with it.
 */
function Typed(props: r<{ hint: string; onPick: (emoji: string) => void }>) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const margin = screenMargin(theme.layout.screenMargins, width).list;
  const [text, setText] = useState("");
  const emoji = pastedEmoji(text);
  return (
    <View style={{ gap: theme.layout.item }}>
      <View style={{ paddingHorizontal: margin }}>
        <SearchField
          value={text}
          onChange={setText}
          placeholder={props.hint}
          placement="inSheet"
          onSubmit={() => {
            if (emoji !== null) props.onPick(emoji);
          }}
        />
      </View>
      {emoji !== null && (
        <Touchable
          accessibilityLabel={`React with ${emoji}`}
          onPress={() => props.onPick(emoji)}
        >
          <View
            style={{
              height: theme.size.hit,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text textStyle="heading">{emoji}</Text>
          </View>
        </Touchable>
      )}
    </View>
  );
}

/**
 * The list, down to the sheet's bottom edge: a share of the window that reaches it (iOS sizes its sheet itself, so
 * the sheet gives no room), and scrolls under the home indicator with its last row able to clear it, never clipped inside the sheet.
 */
function List(props: r<{ onPick: (emoji: string) => void }>) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const room = useSheetRoom();
  const theme = useTheme();
  // The sheet's room is what is left under its title: the search field above the list takes part of it, but the sheet reaches the window's bottom edge past
  // the room (the home indicator's zone), so the list takes the room whole and a gap more, and its last row clears the indicator.
  const left = room === null ? height * LIST_SHARE : room + theme.layout.item;
  return (
    <View style={{ height: left }}>
      <FlashList
        data={LINES}
        keyExtractor={(line: r<EmojiLine>) => line.key}
        getItemType={(line: r<EmojiLine>) => line.kind}
        renderItem={({ item }: r<{ item: EmojiLine }>) => (
          <Line line={item} onPick={props.onPick} />
        )}
        contentContainerStyle={{ paddingBottom: insets.bottom }}
        ListFooterComponent={<View style={{ height: theme.size.hit }} />}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      />
    </View>
  );
}

/**
 * The emoji picker of a message's reactions (C150): the reaction palette's "+"
 * opens it, and one tap on any emoji reacts with it. A sheet of the kit with
 * the emoji in sections, and the kit's search field under the title that takes
 * any emoji the list does not hold (a skin tone, a flag, a sequence): typed with
 * the system's emoji keyboard or pasted, and reacted with by the row under it. The list is bundled
 * (`emojiSet`); no emoji library is added.
 */
export function EmojiPicker(props: r<EmojiPickerProps>) {
  const theme = useTheme();
  return (
    <Sheet
      open={props.open}
      onDismiss={props.onDismiss}
      title={props.title}
      detents={["large"]}
    >
      <View style={{ gap: theme.layout.item }}>
        <Typed hint={props.fieldHint} onPick={props.onPick} />
        <List onPick={props.onPick} />
      </View>
    </Sheet>
  );
}
