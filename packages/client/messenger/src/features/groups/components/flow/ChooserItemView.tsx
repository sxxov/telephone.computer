import { Pressable, StyleSheet, View } from "react-native";
import { chatTitle } from "../../../../lib/names";
import { HIDDEN } from "../../../../ui/components/a11y";
import { Avatar } from "../../../../ui/components/Avatar";
import { pressFeedback } from "../../../../ui/components/press";
import { Text } from "../../../../ui/components/Text";
import {
  LIST,
  segmentCorners,
  type Segment,
} from "../../../../ui/theme/expressive";
import { useListSurface } from "../../../../ui/theme/surface";
import { useTheme } from "../../../../ui/theme/useTheme";
import type { ChatListRow } from "../../../chats/merge";
import {
  chatSubtitle,
  INDEX_GUTTER,
  INDEX_ROOM,
  type ChooserItem,
} from "../../chooser";
import { PICK_MARK, PickMark } from "./PickMark";

/** The avatar's size in a chooser row. */
const AVATAR = 40;

/**
 * A letter's header: a quiet title that sticks to the top of the list on
 * Android. There it is M3's list section header, titleSmall in
 * onSurfaceVariant, 16 dp in from its group's edge (so in line with the rows'
 * text), 16 dp under the group before and 8 dp over its own (ui.md 1.10), on
 * the page's colour so a stuck header hides the rows under it.
 */
function LetterHeader(props: r<{ letter: string }>) {
  const theme = useTheme();
  const ios = theme.platform === "ios";
  return (
    <View
      style={{
        paddingLeft: ios ? theme.space.lg : theme.space.lg * 2,
        paddingRight: ios ? theme.space.lg : INDEX_GUTTER + theme.space.lg,
        paddingTop: ios ? theme.space.md : theme.space.lg,
        paddingBottom: ios ? theme.space.xs : theme.space.sm,
        backgroundColor: theme.tokens.backgroundList,
      }}
    >
      <Text
        role={ios ? "caption" : "callout"}
        strong
        color="mutedForeground"
        header
      >
        {props.letter}
      </Text>
    </View>
  );
}

type ChatRowProps = {
  row: ChatListRow;
  selected: boolean;
  disabled: boolean;
  onToggle: (row: r<ChatListRow>) => void;
  /** Where the row sits in its letter's group, for Android's segments. */
  segment: Segment;
};

/**
 * Android: a chat as a segment of its letter's M3 Expressive list group: a
 * segment in the page's segment colour inside the margins (the trailing one
 * leaving the A–Z index its gutter, which `ListSegment` has no room for), large corners outside the group and extra small ones
 * between segments, 2 dp apart; inside, M3's two-line list item: 16 dp at the
 * sides, the 40 dp avatar 12 dp from the text, the chat's name in titleMedium
 * over its source in bodyMedium, Material's `Checkbox` at the end (DR-17). The
 * ripple is clipped to the segment.
 */
function AndroidChatRow(props: r<ChatRowProps>) {
  const theme = useTheme();
  // The segment's fill follows the page under the list (surfaceContainer on the flow's plain page).
  const { segment } = useListSurface();
  const { summary } = props.row;
  const title = chatTitle(summary);
  const subtitle = chatSubtitle(props.row);
  const last = props.segment.index === props.segment.count - 1;
  return (
    <View
      style={[
        {
          marginLeft: theme.space.lg,
          marginRight: INDEX_GUTTER,
          marginBottom: last ? 0 : LIST.gap,
          backgroundColor: segment,
          overflow: "hidden",
        },
        segmentCorners(props.segment),
      ]}
    >
      <Pressable
        accessibilityRole="checkbox"
        accessibilityLabel={`${title}, ${subtitle}`}
        accessibilityState={{
          checked: props.selected,
          disabled: props.disabled,
        }}
        disabled={props.disabled}
        onPress={() => props.onToggle(props.row)}
        {...pressFeedback(
          theme,
          {
            minHeight: LIST.twoLine,
            flexDirection: "row",
            alignItems: "center",
            gap: LIST.between,
            paddingHorizontal: theme.space.lg,
            paddingVertical: LIST.vertical,
          },
          { row: true },
        )}
      >
        <Avatar
          name={title}
          seed={summary.chatKey}
          size={AVATAR}
          network={summary.network}
          ring="card"
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            role="headline"
            color={props.disabled ? "disabledForeground" : "foreground"}
            numberOfLines={1}
          >
            {title}
          </Text>
          <Text role="callout" color="mutedForeground" numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
        <PickMark checked={props.selected} />
      </Pressable>
    </View>
  );
}

/**
 * A chat as a row of the plain list, as the platform picks several from a
 * list (DR-17): iOS leads the row with the selection circle of a list in
 * multi-select, as Mail and Contacts do in edit mode; Android ends it with
 * Material's `Checkbox`. The row is the control (a checkbox to a screen
 * reader), and the mark is decoration that takes no touch of its own.
 */
function ChatRow(props: r<ChatRowProps>) {
  const theme = useTheme();
  if (theme.platform === "android") return <AndroidChatRow {...props} />;
  const { summary } = props.row;
  const title = chatTitle(summary);
  const subtitle = chatSubtitle(props.row);
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={`${title}, ${subtitle}`}
      accessibilityState={{ checked: props.selected, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={() => props.onToggle(props.row)}
      {...pressFeedback(
        theme,
        {
          minHeight: theme.size.rowTall,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.lg,
          paddingLeft: theme.space.lg,
          paddingRight: theme.space.sm + INDEX_ROOM,
          paddingVertical: theme.space.sm,
        },
        { row: true },
      )}
    >
      <PickMark checked={props.selected} />
      <Avatar
        name={title}
        seed={summary.chatKey}
        size={AVATAR}
        network={summary.network}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          role="body"
          color={props.disabled ? "disabledForeground" : "foreground"}
          numberOfLines={1}
        >
          {title}
        </Text>
        <Text role="caption" color="mutedForeground" numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      {theme.platform === "ios" && (
        <View
          {...HIDDEN}
          style={{
            position: "absolute",
            left: theme.space.lg * 3 + PICK_MARK + AVATAR,
            right: 0,
            bottom: 0,
            height: StyleSheet.hairlineWidth,
            backgroundColor: theme.tokens.border,
          }}
        />
      )}
    </Pressable>
  );
}

/** One item of the chooser's list: a letter's header, or a chat. */
export function ChooserItemView(
  props: r<{
    item: ChooserItem;
    isSelected: (chatKey: string) => boolean;
    disabled: boolean;
    onToggle: (row: r<ChatListRow>) => void;
    /** Where a chat sits in its letter's group (Android's segments); a lone segment when not given. */
    segment?: Segment | null;
  }>,
) {
  const { item } = props;
  if (item.kind === "letter") return <LetterHeader letter={item.letter} />;
  return (
    <ChatRow
      row={item.row}
      selected={props.isSelected(item.row.chatKey)}
      disabled={props.disabled}
      onToggle={props.onToggle}
      segment={props.segment ?? { index: 0, count: 1 }}
    />
  );
}
