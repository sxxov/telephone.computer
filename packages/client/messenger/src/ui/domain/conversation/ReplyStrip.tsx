import { Pressable, useWindowDimensions, View } from "react-native";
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

/**
 * The suggestions' count in a capsule: the number alone, no decoration
 * (AD0-49, AD0-33). The strip is the inset tone on both platforms, so the
 * capsule is the raised step on it.
 */
function Count(props: r<{ count: number }>) {
  const theme = useTheme();
  if (props.count <= 0) return null;
  const { screen } = theme.color.surface;
  return (
    <View
      accessible={false}
      style={{
        minWidth: strip.countHeight,
        height: strip.countHeight,
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: theme.spacing[3],
        borderRadius: strip.countHeight / 2,
        backgroundColor: screen.raised,
      }}
    >
      <Text textStyle="caption" strong>
        {String(props.count)}
      </Text>
    </View>
  );
}

/** With a sheet: the count and the chevron up, the strip's controls. */
function Controls(props: r<{ count: number }>) {
  const theme = useTheme();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.spacing[3],
      }}
    >
      <Count count={props.count} />
      <Icon name="up" size="iconButtonSmall" />
    </View>
  );
}

/** The message's clone: its sender and up to two lines (ui.md 3.4); at large text the controls take a line of their own under it. */
function Clone(props: r<ReplyStripProps & { controlsBelow: boolean }>) {
  const theme = useTheme();
  return (
    <View style={{ flex: 1, minWidth: 0, gap: theme.spacing[1] }}>
      <View>
        <Text textStyle="supporting" strong tone="secondary" lines={1}>
          {props.name}
        </Text>
        <Text textStyle="supporting" lines={2}>
          {props.text}
        </Text>
      </View>
      {props.controlsBelow && props.expand !== null && (
        <Controls count={props.count} />
      )}
    </View>
  );
}

/**
 * The strip's row: the Reply glyph, the message's clone, and, with a sheet,
 * the count and the chevron. Its glyphs share one size and one tone, the
 * close button's (AD0-49). From the large-text threshold the count and the
 * chevron move under the clone, so the message keeps the width (AD0-73).
 */
function Row(props: r<ReplyStripProps>) {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const controlsBelow = fontScale >= theme.layout.largeTextFrom;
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
      <Icon name="reply" size="iconButtonSmall" />
      <View
        style={{
          alignSelf: "stretch",
          width: CONVERSATION.quote.bar,
          borderRadius: CONVERSATION.quote.bar,
          backgroundColor: theme.color.text.secondary,
        }}
      />
      <Clone {...props} controlsBelow={controlsBelow} />
      {!controlsBelow && props.expand !== null && (
        <Controls count={props.count} />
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
 * clone of the message (its sender and two lines), the number of suggestions
 * waiting and a chevron up; tapping it brings the sheet up again. A reply with
 * no sheet shows the same strip without them. The close button at its end
 * ends the reply.
 */
export function ReplyStrip(props: r<ReplyStripProps>) {
  const theme = useTheme();
  // The inset tone of every field, flat on both platforms: no glass, rim or shadow (AD1-1).
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        borderRadius: theme.radius.card,
        overflow: "hidden",
        backgroundColor: theme.color.surface.screen.inset,
      }}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Row {...props} />
      </View>
      <IconButton
        icon="close"
        emphasis="tertiary"
        size="small"
        accessibilityLabel={props.closeLabel}
        onPress={props.onClose}
      />
    </View>
  );
}
