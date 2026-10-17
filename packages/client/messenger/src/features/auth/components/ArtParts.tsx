import type { SourceNetwork } from "@common/contracts/source";
import type { ReactNode } from "react";
import { View } from "react-native";
import { GlassSurface } from "../../../ui/components/GlassSurface";
import { Icon } from "../../../ui/components/Icon";
import type { Layout } from "../../../ui/components/layout";
import { Text } from "../../../ui/components/Text";
import type { IconName } from "../../../ui/icons";
import { NETWORKS } from "../../../ui/networks";
import { cornerStyle, corners } from "../../../ui/theme/radius";
import { useTheme } from "../../../ui/theme/useTheme";

// The pieces the first run's illustrations are drawn from: shapes, Lucide
// glyphs and the theme's colours, never a real logo. Each sits at a place in
// the 350 by 280 box (FirstRunPage), so they take a `place`.

/** Where a piece sits in the illustration box. */
export type Place = { left: number; top: number; width?: number };

function placed(place: r<Place>): Layout {
  return {
    position: "absolute",
    left: place.left,
    top: place.top,
    ...(place.width === undefined ? {} : { width: place.width }),
  };
}

/** A round disc with a glyph: an app's mark, or the memory mark. */
export function Disc(
  props: r<{
    place: Place;
    size: number;
    icon: IconName;
    fill: "tint" | SourceNetwork;
  }>,
) {
  const theme = useTheme();
  const fill =
    props.fill === "tint"
      ? theme.colors.tint
      : theme.colors.network[props.fill];
  return (
    <View
      style={[
        {
          width: props.size,
          height: props.size,
          borderRadius: props.size / 2,
          backgroundColor: fill,
          alignItems: "center",
          justifyContent: "center",
        },
        placed(props.place),
      ]}
    >
      <Icon
        name={props.icon}
        size={Math.round(props.size / 2)}
        color={props.fill === "tint" ? "onTint" : "onFixed"}
      />
    </View>
  );
}

/** The disc of a source network, with its generic glyph. */
export function AppDisc(props: r<{ place: Place; network: SourceNetwork }>) {
  return (
    <Disc
      place={props.place}
      size={44}
      icon={NETWORKS[props.network].icon}
      fill={props.network}
    />
  );
}

/** A chat bubble on glass, or the person's own in the tint colour. */
export function Bubble(
  props: r<{ place: Place; children: ReactNode; mine?: boolean }>,
) {
  const theme = useTheme();
  const { bubble, bubbleTight } = theme.radius;
  const mine = props.mine === true;
  const radius = corners({
    topLeft: bubble,
    topRight: bubble,
    bottomRight: mine ? bubbleTight : bubble,
    bottomLeft: mine ? bubble : bubbleTight,
  });
  const body = (
    <View
      style={{
        minHeight: 56,
        paddingHorizontal: theme.space.lg,
        justifyContent: "center",
        ...(mine ? { backgroundColor: theme.colors.bubbleOut } : {}),
      }}
    >
      {props.children}
    </View>
  );
  if (mine)
    return (
      <View
        style={[
          { overflow: "hidden" },
          cornerStyle(radius),
          placed(props.place),
        ]}
      >
        {body}
      </View>
    );
  return (
    <GlassSurface radius={radius} layout={placed(props.place)}>
      {body}
    </GlassSurface>
  );
}

/** A line of text in a bubble. */
export function BubbleText(props: r<{ text: string; mine?: boolean }>) {
  return (
    <Text
      role="body"
      color={props.mine === true ? "onBubbleOut" : "label"}
      numberOfLines={1}
    >
      {props.text}
    </Text>
  );
}
