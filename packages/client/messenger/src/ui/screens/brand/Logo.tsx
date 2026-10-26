import { View } from "react-native";
import Svg, { Defs, LinearGradient, Path, Stop } from "react-native-svg";
import { useTheme } from "../../theme/useTheme";
import { HIDDEN } from "../../primitives/a11y";
import type { Layout } from "../../primitives/placement";
import { DARK_PAINT, LOCKUP_ART, MARK_ART } from "./logoArt";

/** The owner's artwork as the generator reads it from the SVG files. */
type Art = {
  width: number;
  height: number;
  paths: readonly {
    d: string;
    fill: string;
    outline?: { stroke: string; width: string };
  }[];
  gradients: readonly {
    id: string;
    x1: string;
    y1: string;
    x2: string;
    y2: string;
    stops: readonly { offset: string; color: string }[];
  }[];
};

const ART = { mark: MARK_ART, lockup: LOCKUP_ART } as const satisfies Record<
  string,
  Art
>;

/** The label a screen reader gives the brand, in either variant. */
const LOGO_LABEL = "telephone.computer";

export type LogoProps = {
  /** The mark alone, or the mark above the wordmark. */
  variant: "mark" | "lockup";
  /** The drawn height in points; the width follows the artwork. Natural size when absent. */
  size?: number;
  layout?: Layout | undefined;
};

/**
 * The brand mark or lockup, drawn from the owner's SVG paths and never
 * restyled otherwise. The artwork is drawn for a light page: black, with a grey
 * fade at the foot of the capsules. On a dark page the same shapes take the
 * colours of `DARK_PAINT` (scripts/brand-art.ts, which draws the dark splash
 * with them too); a colour it does not list is drawn as the artwork has it.
 */
export function Logo(props: r<LogoProps>) {
  const dark = useTheme().scheme === "dark";
  const paint = (color: string): string =>
    dark ? (DARK_PAINT[color] ?? color) : color;
  const art: Art = ART[props.variant];
  const height = props.size ?? art.height;
  const width = (height * art.width) / art.height;
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={LOGO_LABEL}
      style={[{ width, height }, props.layout]}
    >
      <Svg
        {...HIDDEN}
        width={width}
        height={height}
        viewBox={`0 0 ${String(art.width)} ${String(art.height)}`}
      >
        <Defs>
          {art.gradients.map((gradient) => (
            <LinearGradient
              key={gradient.id}
              id={gradient.id}
              x1={gradient.x1}
              y1={gradient.y1}
              x2={gradient.x2}
              y2={gradient.y2}
              gradientUnits="userSpaceOnUse"
            >
              {gradient.stops.map((stop) => (
                <Stop
                  key={stop.offset}
                  offset={stop.offset}
                  stopColor={paint(stop.color)}
                />
              ))}
            </LinearGradient>
          ))}
        </Defs>
        {art.paths.map((path, index) => (
          <Path
            // The artwork is a fixed list; a path has no identity but its place.
            key={index}
            d={path.d}
            fill={paint(path.fill)}
            {...(path.outline === undefined
              ? {}
              : {
                  stroke: paint(path.outline.stroke),
                  strokeWidth: path.outline.width,
                })}
          />
        ))}
      </Svg>
    </View>
  );
}
