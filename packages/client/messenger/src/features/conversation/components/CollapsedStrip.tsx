import { Pressable, View, type ColorValue } from "react-native";
import { GlassSurface } from "../../../ui/components/GlassSurface";
import { Icon } from "../../../ui/components/Icon";
import type { Layout } from "../../../ui/components/layout";
import { pressFeedback } from "../../../ui/components/press";
import { Text } from "../../../ui/components/Text";
import { useTheme } from "../../../ui/theme/useTheme";

export type CollapsedStripProps = {
  /** Who sent the message the sheet is for, as its bubble names them; "You" for the user's own. */
  name: string;
  /** The name's colour: the sender's tint from the avatar table. */
  nameColor: ColorValue;
  /** The message's text, a clone of the bubble's. */
  text: string;
  /** How many suggestions wait; none draws no count. */
  count: number;
  onExpand: () => void;
  layout?: Layout | undefined;
};

/** Floating cards are 28 round; the strip is 56 or more high. */
const RADIUS = 28;
const MIN_HEIGHT = 56;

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
 * The reply sheet collapsed, above the composer: the Reply icon, a clone of
 * the message (its sender and up to two lines), the number of suggestions
 * waiting, and a chevron up. Tapping it opens the sheet again.
 */
export function CollapsedStrip(props: r<CollapsedStripProps>) {
  const theme = useTheme();
  const noun =
    props.count === 1
      ? "1 reply suggestion"
      : `${String(props.count)} reply suggestions`;
  return (
    <GlassSurface radius={RADIUS} interactive layout={props.layout}>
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
            minHeight: MIN_HEIGHT,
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
            <Text role="callout" strong tint={props.nameColor}>
              {props.name}
            </Text>
            {`\n${props.text}`}
          </Text>
        </View>
        <Count count={props.count} />
        <Icon name="up" size={20} color="labelSecondary" />
      </Pressable>
    </GlassSurface>
  );
}
