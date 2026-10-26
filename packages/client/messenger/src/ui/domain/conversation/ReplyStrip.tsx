import { Pressable, View } from "react-native";
import { GlassSurface } from "./parts/GlassSurface";
import { pressFeedback } from "../../primitives/press";
import { IconButton } from "../../controls/IconButton";
import { Icon } from "../../primitives/Icon";
import { Text } from "../../primitives/Text";
import { CONVERSATION } from "../../theme/conversation";
import { useTheme } from "../../theme/useTheme";

const { strip } = CONVERSATION;

export type ReplyStripProps = {
  /** Who sent the message the reply answers, as its bubble names them; "You" for the user's own. */
  name: string;
  /** The message's text, a clone of the bubble's. */
  text: string;
  /** How many suggestions wait; none draws no count. */
  count: number;
  /** Brings the reply sheet up again, and what a screen reader says it does; null for a reply with no sheet. */
  expand: { onPress: () => void; label: string } | null;
  /** What a screen reader says for a strip with no sheet: "Replying to Mei". */
  replyingLabel: string;
  /** Ends the reply: the strip and the sheet go. */
  onClose: () => void;
  /** What a screen reader says for the close button: "Cancel reply". */
  closeLabel: string;
};

/** The suggestions' count in a capsule: the Memory glyph and the number, nothing else. */
function Count(props: r<{ count: number }>) {
  const theme = useTheme();
  if (props.count <= 0) return null;
  return (
    <View
      accessible={false}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.spacing[1],
        height: strip.countHeight,
        paddingHorizontal: theme.spacing[3],
        borderRadius: strip.countHeight / 2,
        backgroundColor: theme.color.surface.screen.inset,
      }}
    >
      <Icon name="memory" size="caption" tone="accent" />
      <Text textStyle="caption" strong>
        {String(props.count)}
      </Text>
    </View>
  );
}

/** The strip's row: the Reply glyph, the message's clone, and, with a sheet, the count and the chevron. */
function Row(props: r<ReplyStripProps>) {
  const theme = useTheme();
  const box = {
    minHeight: Math.max(strip.minHeight, theme.size.hit),
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    paddingVertical: theme.spacing[2],
    paddingLeft: theme.spacing[4],
  } as const;
  const content = (
    <>
      <Icon name="reply" size="supporting" tone="accent" />
      <View
        style={{
          alignSelf: "stretch",
          width: CONVERSATION.quote.bar,
          borderRadius: CONVERSATION.quote.bar,
          backgroundColor: theme.color.accent.fill,
        }}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text textStyle="supporting" strong tone="secondary" lines={1}>
          {props.name}
        </Text>
        <Text textStyle="supporting" lines={1}>
          {props.text}
        </Text>
      </View>
      {props.expand !== null && <Count count={props.count} />}
      {props.expand !== null && (
        <Icon name="up" size="supporting" tone="secondary" />
      )}
    </>
  );
  if (props.expand === null)
    return (
      <View accessible accessibilityLabel={props.replyingLabel} style={box}>
        {content}
      </View>
    );
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.expand.label}
      onPress={props.expand.onPress}
      {...pressFeedback(theme, box, { row: true })}
    >
      {content}
    </Pressable>
  );
}

/**
 * The reply's strip (ui.md 3.4), an ordinary row above the composer and the
 * one reply indicator (C137): the reply sheet shrunk back. The Reply glyph, a
 * clone of the message (its sender and a line), the number of suggestions
 * waiting and a chevron up; tapping it brings the sheet up again. A reply with
 * no sheet shows the same strip without them. The close button at its end
 * ends the reply.
 */
export function ReplyStrip(props: r<ReplyStripProps>) {
  const theme = useTheme();
  return (
    <GlassSurface radius={theme.radius.card}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Row {...props} />
        </View>
        <IconButton
          icon="close"
          emphasis="tertiary"
          accessibilityLabel={props.closeLabel}
          onPress={props.onClose}
        />
      </View>
    </GlassSurface>
  );
}
