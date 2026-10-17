import { Pressable, View } from "react-native";
import { BarButton } from "../../composer/components/ComposerView";
import { GlassSurface } from "../../../ui/components/GlassSurface";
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
  /** Opens the half sheet. */
  onExpand: () => void;
  /** Ends the reply: the strip and the sheet go. */
  onClose: () => void;
};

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
        backgroundColor: theme.tokens.accent,
      }}
    >
      <Icon name="memory" size={14} color="primary" />
      <Text role="caption" strong color="accentForeground">
        {String(props.count)}
      </Text>
    </View>
  );
}

/**
 * The reply sheet as a strip, an ordinary row above the composer (never a
 * sheet, so nothing covers the composer): the Reply icon, a clone of the
 * message (its sender and up to two lines), the number of suggestions
 * waiting, and a chevron up. Tapping the row opens the half sheet; the close
 * button at its end ends the reply.
 */
export function CollapsedStrip(props: r<CollapsedStripProps>) {
  const theme = useTheme();
  const noun =
    props.count === 1
      ? "1 reply suggestion"
      : `${String(props.count)} reply suggestions`;
  return (
    <GlassSurface radius={theme.radius.card}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <View style={{ flex: 1, minWidth: 0 }}>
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
                minHeight: Math.max(56, theme.size.hit),
                flexDirection: "row",
                alignItems: "center",
                gap: theme.space.md - 2,
                paddingVertical: theme.space.sm,
                paddingLeft: theme.space.lg,
              },
              { row: true },
            )}
          >
            <Icon name="reply" size={20} color="primary" />
            <View
              style={{
                alignSelf: "stretch",
                width: 3,
                borderRadius: 2,
                backgroundColor: theme.tokens.primary,
              }}
            />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text role="callout" numberOfLines={2}>
                <Text role="callout" strong color="mutedForeground">
                  {props.name}
                </Text>
                {`\n${props.text}`}
              </Text>
            </View>
            <Count count={props.count} />
            <Icon name="up" size={20} color="mutedForeground" />
          </Pressable>
        </View>
        <BarButton
          label="Close reply suggestions"
          icon="close"
          onPress={props.onClose}
        />
      </View>
    </GlassSurface>
  );
}
