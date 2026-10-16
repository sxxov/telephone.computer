import { View } from "react-native";
import { HIDDEN } from "../../../../ui/components/a11y";
import { Avatar } from "../../../../ui/components/Avatar";
import { Icon } from "../../../../ui/components/Icon";
import { NetworkBadge } from "../../../../ui/components/NetworkBadge";
import { withAlpha } from "../../../../ui/theme/color";
import { useTheme } from "../../../../ui/theme/useTheme";

/** The picture's box: a fixed size, as in the design, centred on the screen. */
const WIDTH = 358;
const HEIGHT = 240;
const BUBBLE_RADIUS = 28;

/** A grey stand-in for a line of text inside a bubble. */
function Line(props: r<{ width: number; color: string }>) {
  return (
    <View
      style={{
        width: props.width,
        height: 10,
        borderRadius: 5,
        backgroundColor: props.color,
      }}
    />
  );
}

/** The bubble from someone else: an avatar and two lines. */
function IncomingBubble() {
  const theme = useTheme();
  return (
    <View
      style={{
        position: "absolute",
        left: 24,
        top: 24,
        width: 186,
        height: 88,
        borderRadius: BUBBLE_RADIUS,
        backgroundColor: theme.colors.bubbleIn,
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space.md,
        paddingHorizontal: theme.space.lg,
      }}
    >
      <Avatar name="Mum" size={36} />
      <View style={{ gap: theme.space.sm }}>
        <Line width={100} color={theme.colors.separator} />
        <Line width={76} color={theme.colors.separator} />
      </View>
    </View>
  );
}

/** The user's bubble, with a suggestion chip carrying a memory sparkle. */
function OutgoingBubble() {
  const theme = useTheme();
  const line = withAlpha(theme.colors.onBubbleOut, 0.92);
  return (
    <View
      style={{
        position: "absolute",
        left: 112,
        top: 96,
        width: 222,
        height: 96,
        borderRadius: BUBBLE_RADIUS,
        backgroundColor: theme.colors.bubbleOut,
        justifyContent: "center",
        gap: theme.space.sm,
        paddingHorizontal: theme.space.xxl,
      }}
    >
      <Line width={132} color={line} />
      <Line width={96} color={line} />
      <View
        style={{
          height: 20,
          width: 104,
          borderRadius: 10,
          backgroundColor: withAlpha(theme.colors.onBubbleOut, 0.22),
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.xs,
          paddingHorizontal: theme.space.sm,
        }}
      >
        <Icon name="memory" size={12} color="onBubbleOut" />
        <Line width={48} color={withAlpha(theme.colors.onBubbleOut, 0.85)} />
      </View>
    </View>
  );
}

/**
 * What a Space is, drawn from shapes: an incoming and an outgoing chat bubble
 * that overlap, a memory sparkle in a soft disc, and the three networks'
 * badges. It is decoration, so a screen reader skips it.
 */
export function SpaceIllustration() {
  const theme = useTheme();
  return (
    <View
      {...HIDDEN}
      style={{
        width: WIDTH,
        height: HEIGHT,
        maxWidth: "100%",
        alignSelf: "center",
      }}
    >
      <IncomingBubble />
      <OutgoingBubble />
      <View
        style={{
          position: "absolute",
          right: 24,
          top: 0,
          width: 80,
          height: 80,
          borderRadius: 40,
          backgroundColor: withAlpha(theme.colors.tint, 0.12),
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name="memory" size={40} color="tint" />
      </View>
      <View
        style={{
          position: "absolute",
          left: 24,
          bottom: 8,
          flexDirection: "row",
          gap: theme.space.sm,
        }}
      >
        <NetworkBadge network="whatsapp" ring="page" decorative />
        <NetworkBadge network="instagram" ring="page" decorative />
        <NetworkBadge network="facebook_messenger" ring="page" decorative />
      </View>
    </View>
  );
}
