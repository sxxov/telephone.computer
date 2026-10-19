import { StyleSheet, View, useWindowDimensions } from "react-native";
import type { ColorValue } from "react-native";
import { HIDDEN } from "../../../../ui/components/a11y";
import { Avatar } from "../../../../ui/components/Avatar";
import { BrandLogo } from "../../../../ui/components/BrandLogo";
import { ExpressiveShape } from "../../../../ui/components/ExpressiveShape";
import { Icon } from "../../../../ui/components/Icon";
import { NetworkBadge } from "../../../../ui/components/NetworkBadge";
import { useTheme } from "../../../../ui/theme/useTheme";

/** The picture's own size; it is scaled to fit a narrower screen. */
const WIDTH = 358;
const HEIGHT = 240;
const BUBBLE_RADIUS = 28;
/** The room the screen keeps at the picture's two sides. */
const SIDE = 32;

/**
 * A stand-in for a line of text inside a bubble. A system colour cannot be
 * mixed with alpha, so a fainter line is the same colour at a lower opacity.
 */
function Line(
  props: r<{ width: number; color: ColorValue; opacity?: number }>,
) {
  return (
    <View
      style={{
        width: props.width,
        height: 10,
        borderRadius: 5,
        backgroundColor: props.color,
        opacity: props.opacity ?? 1,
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
        backgroundColor: theme.tokens.bubbleIn,
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space.md,
        paddingHorizontal: theme.space.lg,
      }}
    >
      <Avatar name="Mum" size={36} />
      <View style={{ gap: theme.space.sm }}>
        <Line width={100} color={theme.tokens.border} />
        <Line width={76} color={theme.tokens.border} />
      </View>
    </View>
  );
}

/** The user's bubble, with a suggestion chip carrying a memory sparkle. */
function OutgoingBubble() {
  const theme = useTheme();
  const line = theme.tokens.bubbleOutForeground;
  return (
    <View
      style={{
        position: "absolute",
        left: 112,
        top: 96,
        width: 222,
        height: 96,
        borderRadius: BUBBLE_RADIUS,
        backgroundColor: theme.tokens.bubbleOut,
        justifyContent: "center",
        gap: theme.space.sm,
        paddingHorizontal: theme.space.xxl,
      }}
    >
      <Line width={132} color={line} opacity={0.92} />
      <Line width={96} color={line} opacity={0.92} />
      <View
        style={{
          height: 20,
          width: 104,
          borderRadius: 10,
          flexDirection: "row",
          alignItems: "center",
          gap: theme.space.xs,
          paddingHorizontal: theme.space.sm,
        }}
      >
        <View
          {...HIDDEN}
          style={[
            StyleSheet.absoluteFill,
            {
              borderRadius: 10,
              backgroundColor: theme.tokens.bubbleOutForeground,
              opacity: 0.22,
            },
          ]}
        />
        <Icon name="memory" size={12} color="bubbleOutForeground" />
        <Line
          width={48}
          color={theme.tokens.bubbleOutForeground}
          opacity={0.85}
        />
      </View>
    </View>
  );
}

/** The memory sparkle above the bubbles: in a soft disc on iOS, in M3 Expressive's sunny shape on Android. */
function MemoryDisc() {
  const theme = useTheme();
  const glyph = <Icon name="memory" size={40} color="primary" />;
  const place = { position: "absolute", right: 24, top: 0 } as const;
  if (theme.platform === "android")
    return (
      <View style={place}>
        <ExpressiveShape shape="sunny" size={88} fill={theme.tokens.accent}>
          {glyph}
        </ExpressiveShape>
      </View>
    );
  return (
    <View
      style={{
        ...place,
        width: 80,
        height: 80,
        borderRadius: 40,
        backgroundColor: theme.tokens.accent,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {glyph}
    </View>
  );
}

const NETWORK_ORDER = ["whatsapp", "instagram", "facebook_messenger"] as const;

/** The three chat apps a Space's chats come from: their badges on iOS, their real logos on Android (C137). */
function Networks() {
  const theme = useTheme();
  const android = theme.platform === "android";
  return (
    <View
      style={{
        position: "absolute",
        left: 24,
        bottom: 8,
        flexDirection: "row",
        gap: theme.space.sm,
      }}
    >
      {NETWORK_ORDER.map((network) =>
        android ? (
          <BrandLogo key={network} network={network} size={24} />
        ) : (
          <NetworkBadge
            key={network}
            network={network}
            ring="background"
            decorative
          />
        ),
      )}
    </View>
  );
}

/**
 * What a Space is, drawn from shapes: an incoming and an outgoing chat bubble
 * that overlap, a memory sparkle in a soft disc (Android: M3 Expressive's
 * sunny shape), and the three networks (Android: their real logos). It scales down with the screen's width (the shapes carry no real
 * text, so nothing can overflow), and a screen reader skips it.
 */
export function SpaceIllustration() {
  const scale = Math.min(1, (useWindowDimensions().width - SIDE) / WIDTH);
  return (
    <View {...HIDDEN} style={{ height: HEIGHT * scale, alignItems: "center" }}>
      <View
        style={{
          width: WIDTH,
          height: HEIGHT,
          transform: [{ scale }],
          transformOrigin: "top",
        }}
      >
        <IncomingBubble />
        <OutgoingBubble />
        <MemoryDisc />
        <Networks />
      </View>
    </View>
  );
}
