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
  /** Brings the sheet up again; null for a reply with no sheet (a message with no suggestions), whose strip only says what it answers. */
  onExpand: (() => void) | null;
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

/** What a screen reader says the strip's press does. */
function expandLabel(name: string, count: number): string {
  if (count <= 0) return `Show reply suggestions for ${name}'s message`;
  const noun =
    count === 1 ? "1 reply suggestion" : `${String(count)} reply suggestions`;
  return `Show ${noun} for ${name}'s message`;
}

/** The strip's row: the Reply icon, the message's clone, and, with a sheet, the count and the chevron. */
function Row(props: r<CollapsedStripProps>) {
  const theme = useTheme();
  const box = {
    minHeight: Math.max(56, theme.size.hit),
    flexDirection: "row",
    alignItems: "center",
    gap: theme.space.md - 2,
    paddingVertical: theme.space.sm,
    paddingLeft: theme.space.lg,
  } as const;
  const content = (
    <>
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
      {props.onExpand !== null && <Count count={props.count} />}
      {props.onExpand !== null && (
        <Icon name="up" size={20} color="mutedForeground" />
      )}
    </>
  );
  if (props.onExpand === null)
    return (
      <View
        accessible
        accessibilityLabel={`Replying to ${props.name}`}
        style={box}
      >
        {content}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={expandLabel(props.name, props.count)}
      onPress={props.onExpand}
      {...pressFeedback(theme, box, { row: true })}
    >
      {content}
    </Pressable>
  );
}

/**
 * The reply's strip, an ordinary row above the composer: the one reply
 * indicator (C137). It is the reply sheet shrunk back: the Reply icon, a clone
 * of the message (its sender and up to two lines), the number of suggestions
 * waiting, and a chevron up; tapping it brings the sheet up again. A reply
 * with no sheet (a message with no suggestions) shows the same strip without
 * them. The close button at its end ends the reply.
 */
export function CollapsedStrip(props: r<CollapsedStripProps>) {
  const theme = useTheme();
  return (
    <GlassSurface radius={theme.radius.card}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Row {...props} />
        </View>
        <BarButton label="Cancel reply" icon="close" onPress={props.onClose} />
      </View>
    </GlassSurface>
  );
}
