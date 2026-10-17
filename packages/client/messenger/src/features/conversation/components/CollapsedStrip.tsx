import { Pressable, View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { pressFeedback } from "../../../ui/components/press";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";

export type CollapsedStripProps = {
  /** Who sent the message the sheet is for, as its bubble names them; "You" for the user's own. */
  name: string;
  /** The message's text, a clone of the bubble's. */
  text: string;
  /** How many suggestions wait; none draws no count. */
  count: number;
  onExpand: () => void;
};

/** The strip's row is at least this high, and the sheet's drag indicator has this much room above it. */
const MIN_HEIGHT = 56;
const INDICATOR_ROOM = 20;

/** The suggestions' count in a capsule: the Memory icon and the number, nothing else. */
function Count(props: r<{ count: number }>) {
  const theme = useTheme();
  if (props.count <= 0) return null;
  return (
    <View
      accessible={false}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space.xs,
        height: 32,
        paddingHorizontal: theme.space.md - 2,
        borderRadius: 16,
        backgroundColor: theme.colors.tintContainer,
      }}
    >
      <Icon name="memory" size={14} color="tint" />
      <Text role="caption" strong color="onTintContainer">
        {String(props.count)}
      </Text>
    </View>
  );
}

/**
 * The reply sheet at its strip height: the Reply icon, a clone of the message
 * (its sender and up to two lines), the number of suggestions waiting, and a
 * chevron up. It is the content of the platform's sheet, which draws the
 * glass, the drag indicator and the gestures: tapping the strip opens the
 * sheet to half height, as dragging it up does, and dragging it down closes it.
 */
export function CollapsedStrip(props: r<CollapsedStripProps>) {
  const theme = useTheme();
  const noun =
    props.count === 1
      ? "1 reply suggestion"
      : `${String(props.count)} reply suggestions`;
  return (
    <View style={{ paddingTop: INDICATOR_ROOM }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          props.count > 0
            ? `Show ${noun} for ${props.name}'s message`
            : `Show reply suggestions for ${props.name}'s message`
        }
        onPress={props.onExpand}
        {...pressFeedback(
          theme,
          {
            minHeight: Math.max(MIN_HEIGHT, theme.size.hit),
            flexDirection: "row",
            alignItems: "center",
            gap: theme.space.md - 2,
            paddingVertical: theme.space.sm,
            paddingLeft: theme.space.lg,
            paddingRight: theme.space.md + 2,
          },
          { row: true },
        )}
      >
        <Icon name="reply" size={20} color="tint" />
        <View
          style={{
            alignSelf: "stretch",
            width: 3,
            borderRadius: 2,
            backgroundColor: theme.colors.tint,
          }}
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text role="callout" numberOfLines={2}>
            <Text role="callout" strong color="labelSecondary">
              {props.name}
            </Text>
            {`\n${props.text}`}
          </Text>
        </View>
        <Count count={props.count} />
        <Icon name="up" size={20} color="labelSecondary" />
      </Pressable>
    </View>
  );
}
