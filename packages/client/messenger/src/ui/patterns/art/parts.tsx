import type { SourceNetwork } from "@common/contracts/source";
import type { ReactNode } from "react";
import { View, useWindowDimensions, type ColorValue } from "react-native";
import { Icon } from "../../primitives/Icon";
import type { Layout } from "../../primitives/placement";
import type { IconName } from "../../icons";
import { cornerStyle, corners } from "../../theme/radius";
import { networkFill, type Theme } from "../../theme/theme";
import { useTheme } from "../../theme/useTheme";
import { BrandArt } from "../../identity/art/BrandArt";
import { ExpressiveShape } from "../../identity/shape/ExpressiveShape";

// The pieces the app's illustrations are drawn from (moved from the first
// run's ArtParts, its API unchanged; ui-library.md §7.8): shapes, symbols,
// the theme's colours and the linked apps' own logos (C137), never text (the
// words are the page's, outside the picture, so they follow the text size).
// Each sits at a place in a 350 by 280 design and is scaled to the phone's
// width, so the picture is the same shape on every phone.

/** The illustration's design size, in points. */
const ART_WIDTH = 350;
const ART_HEIGHT = 280;
/** A wide phone grows the picture up to this much, and no more. */
const ART_MAX_SCALE = 1.2;

/** How much the 350 by 280 design is scaled: the width the page leaves it, over its own. */
export function useArtScale(): number {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  return Math.min(ART_MAX_SCALE, (width - 2 * theme.spacing[5]) / ART_WIDTH);
}

/** The box an illustration is drawn in, as wide as its scale makes it. */
export function ArtFrame(props: r<{ children: ReactNode }>) {
  const scale = useArtScale();
  return (
    <View
      style={{
        width: ART_WIDTH * scale,
        height: ART_HEIGHT * scale,
        alignSelf: "center",
      }}
    >
      {props.children}
    </View>
  );
}

/** Where a piece sits in the design. */
export type Place = {
  left: number;
  top: number;
  width?: number;
  height?: number;
};

function placed(place: r<Place>, scale: number): Layout {
  return {
    position: "absolute",
    left: place.left * scale,
    top: place.top * scale,
    ...(place.width === undefined ? {} : { width: place.width * scale }),
    ...(place.height === undefined ? {} : { height: place.height * scale }),
  };
}

/** The app's own neutral (`tint`), the grey of a person's avatar (C135), or a network's colour (a linked app's rings). */
type Fill = "tint" | "avatar" | SourceNetwork;

function fillColor(theme: r<Theme>, fill: Fill): ColorValue {
  if (fill === "tint") return theme.color.accent.fill;
  return fill === "avatar" ? theme.avatar.background : networkFill(theme, fill);
}

/** The glyph in the middle of a disc, half its size, in the colour that reads on the disc. */
function DiscGlyph(props: r<{ size: number; icon: IconName; fill: Fill }>) {
  return (
    <Icon
      name={props.icon}
      size={{ fits: Math.round(props.size / 2) }}
      tone={props.fill === "tint" ? "onAccent" : "onMedia"}
    />
  );
}

type DiscProps = {
  size: number;
  icon?: IconName;
  fill: Fill;
  /**
   * The picture's hero: on Android it sits in M3 Expressive's 12-sided cookie
   * (ui.md 1.10), its glyph centred on the shape; iOS keeps the circle.
   */
  hero?: boolean;
  layout?: Layout;
};

/** A round disc, with a glyph when it has one. */
function RoundDisc(props: r<DiscProps>) {
  const theme = useTheme();
  const scale = useArtScale();
  const size = props.size * scale;
  if (props.hero === true && theme.platform === "android")
    return (
      <View style={props.layout}>
        <ExpressiveShape
          shape={{ role: "hero" }}
          size={size}
          fill={fillColor(theme, props.fill)}
        >
          {props.icon !== undefined && (
            <DiscGlyph size={size} icon={props.icon} fill={props.fill} />
          )}
        </ExpressiveShape>
      </View>
    );
  return (
    <View
      style={[
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: fillColor(theme, props.fill),
          alignItems: "center",
          justifyContent: "center",
        },
        props.layout,
      ]}
    >
      {props.icon !== undefined && (
        <DiscGlyph size={size} icon={props.icon} fill={props.fill} />
      )}
    </View>
  );
}

/** A round disc at a place: an app's mark, or the memory mark. */
export function Disc(props: r<Omit<DiscProps, "layout"> & { place: Place }>) {
  const scale = useArtScale();
  return (
    <RoundDisc
      size={props.size}
      fill={props.fill}
      {...(props.hero === true ? { hero: true } : {})}
      {...(props.icon === undefined ? {} : { icon: props.icon })}
      layout={placed(props.place, scale)}
    />
  );
}

/** A linked app's own logo at a place (C137), at the size an app's mark is drawn at unless it says. */
export function AppLogo(
  props: r<{ place: Place; network: SourceNetwork; size?: number }>,
) {
  const scale = useArtScale();
  return (
    <BrandArt
      network={props.network}
      size={(props.size ?? 44) * scale}
      layout={placed(props.place, scale)}
    />
  );
}

/** A disc inside a row or a panel, which places it itself. */
export function InlineDisc(
  props: r<{ size: number; icon?: IconName; fill: Fill }>,
) {
  return (
    <RoundDisc
      size={props.size}
      fill={props.fill}
      {...(props.icon === undefined ? {} : { icon: props.icon })}
    />
  );
}

/** The colour of a bar: a text colour, or the quiet fill (`inset`). */
type BarTone = "primary" | "secondary" | "tertiary" | "onAccent" | "inset";

/** A line of text, as a bar: the picture shows where words go and says none. */
export function Bar(
  props: r<{ width: number; tone?: BarTone; strong?: boolean }>,
) {
  const theme = useTheme();
  const scale = useArtScale();
  const height = (props.strong === true ? 10 : 8) * scale;
  const { text, surface } = theme.color;
  const fills = {
    primary: text.primary,
    secondary: text.secondary,
    tertiary: text.tertiary,
    onAccent: text.onAccent,
    inset: surface.screen.inset,
  };
  return (
    <View
      style={{
        width: props.width * scale,
        height,
        borderRadius: height / 2,
        backgroundColor: fills[props.tone ?? "tertiary"],
      }}
    />
  );
}

/** Pieces side by side, spaced in the design's points. */
export function Row(
  props: r<{ gap?: number; center?: boolean; children: ReactNode }>,
) {
  const scale = useArtScale();
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: props.center === true ? "center" : "flex-start",
        gap: (props.gap ?? 0) * scale,
      }}
    >
      {props.children}
    </View>
  );
}

/** Pieces stacked, spaced in the design's points; `indent` moves them in from the left, `center` centres them. */
export function Column(
  props: r<{
    gap?: number;
    indent?: number;
    center?: boolean;
    children: ReactNode;
  }>,
) {
  const scale = useArtScale();
  return (
    <View
      style={{
        gap: (props.gap ?? 0) * scale,
        paddingLeft: (props.indent ?? 0) * scale,
        ...(props.center === true ? { alignItems: "center" as const } : {}),
      }}
    >
      {props.children}
    </View>
  );
}

/** A filled panel at a place, or inside a row. It is flat: no glass, no shadow. */
export function Panel(
  props: r<{
    place?: Place;
    radius?: number;
    /** The raised surface (the default), or the accent. */
    fill?: "raised" | "accent";
    padding?: number;
    gap?: number;
    children: ReactNode;
  }>,
) {
  const theme = useTheme();
  const scale = useArtScale();
  return (
    <View
      style={[
        {
          borderRadius: props.radius ?? theme.radius.card,
          backgroundColor:
            props.fill === "accent"
              ? theme.color.accent.fill
              : theme.color.surface.screen.raised,
          padding: (props.padding ?? 16) * scale,
          gap: (props.gap ?? 12) * scale,
        },
        props.place === undefined ? undefined : placed(props.place, scale),
      ]}
    >
      {props.children}
    </View>
  );
}

/** A chat bubble made of text bars: the person's own in the bubble-out colour, the others' in the bubble-in colour. */
export function Bubble(
  props: r<{ place: Place; lines: readonly number[]; mine?: boolean }>,
) {
  const theme = useTheme();
  const scale = useArtScale();
  const { bubble, bubbleJoined } = theme.radius;
  const mine = props.mine === true;
  return (
    <View
      style={[
        {
          minHeight: 56 * scale,
          paddingHorizontal: 16 * scale,
          paddingVertical: 14 * scale,
          justifyContent: "center",
          gap: 8 * scale,
          backgroundColor: mine
            ? theme.color.accent.fill
            : theme.color.surface.screen.raised,
        },
        cornerStyle(
          corners({
            topLeft: bubble,
            topRight: bubble,
            bottomRight: mine ? bubbleJoined : bubble,
            bottomLeft: mine ? bubble : bubbleJoined,
          }),
        ),
        placed(props.place, scale),
      ]}
    >
      {props.lines.map((width: number, index: number) => (
        <Bar key={index} width={width} tone={mine ? "onAccent" : "tertiary"} />
      ))}
    </View>
  );
}

/** The soft rings' places in the 350 by 280 design: concentric round its middle. */
const RINGS = [
  { left: 40, top: 5, size: 270, alpha: 0.05 },
  { left: 75, top: 40, size: 200, alpha: 0.07 },
  { left: 107, top: 72, size: 136, alpha: 0.09 },
] as const;

/** Soft rings round the middle of a picture, in one colour. */
export function Rings(props: r<{ fill: Fill }>) {
  const theme = useTheme();
  const scale = useArtScale();
  return (
    <>
      {RINGS.map((ring: r<(typeof RINGS)[number]>) => (
        <View
          key={ring.size}
          style={{
            position: "absolute",
            left: ring.left * scale,
            top: ring.top * scale,
            width: ring.size * scale,
            height: ring.size * scale,
            borderRadius: (ring.size * scale) / 2,
            backgroundColor: fillColor(theme, props.fill),
            opacity: ring.alpha,
          }}
        />
      ))}
    </>
  );
}

/** An app's mark in an orbit, in design points. */
const ORBIT_LOGO = 44;
/** Where the first mark of an orbit sits: ten o'clock, in degrees from three o'clock, clockwise. */
const ORBIT_START = -150;

/**
 * Linked apps' own logos on the middle ring at even angles (AD0-55): the
 * first at ten o'clock, each next one a full turn divided by their number
 * further round, so three sit 120 degrees apart on one ring.
 */
export function Orbit(props: r<{ networks: readonly SourceNetwork[] }>) {
  const ring = RINGS[1];
  const radius = ring.size / 2;
  const middle = { x: ring.left + radius, y: ring.top + radius };
  const step = 360 / Math.max(1, props.networks.length);
  return (
    <>
      {props.networks.map((network: SourceNetwork, index: number) => {
        const angle = ((ORBIT_START + index * step) * Math.PI) / 180;
        return (
          <AppLogo
            key={network}
            network={network}
            size={ORBIT_LOGO}
            place={{
              left: middle.x + radius * Math.cos(angle) - ORBIT_LOGO / 2,
              top: middle.y + radius * Math.sin(angle) - ORBIT_LOGO / 2,
            }}
          />
        );
      })}
    </>
  );
}
