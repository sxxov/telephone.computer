import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import Svg, {
  Defs,
  G,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";
import { networkLabel } from "../../../lib/network";
import { HIDDEN } from "../../primitives/a11y";
import { BRAND_ART, type BrandArt, type BrandLayer } from "./brandShapes";
import type { Layout } from "../../primitives/placement";

/** The box the art is drawn in. */
const BOX = 24;
const GRADIENT_ID = "brand";

export type BrandArtProps = {
  network: SourceNetwork;
  /** The drawn size, in points or dp; the logo is square. */
  size: number;
  /** Set when the logo is the only name of the app on screen; beside the app's name it is decoration. */
  label?: boolean;
  layout?: Layout | undefined;
};

function Layer(props: r<{ layer: BrandLayer }>) {
  const { layer } = props;
  const fill = layer.fill === "gradient" ? `url(#${GRADIENT_ID})` : layer.fill;
  const path = (
    <Path
      d={layer.d}
      fill={fill}
      {...(layer.evenOdd === true ? { fillRule: "evenodd" as const } : {})}
      {...(layer.widen === undefined
        ? {}
        : {
            stroke: fill,
            strokeWidth: layer.widen,
            strokeLinejoin: "round" as const,
          })}
    />
  );
  if (layer.inset === undefined) return path;
  const scale = (BOX - 2 * layer.inset) / BOX;
  return (
    <G transform={`translate(${layer.inset} ${layer.inset}) scale(${scale})`}>
      {path}
    </G>
  );
}

/**
 * A linked app's real logo (C137), in its own colours: WhatsApp's bubble,
 * Messenger's bubble and Instagram's tile. It is vector art, so it is sharp at
 * every size, and the same on both platforms and in both appearances, as the
 * brands draw it.
 */
export function BrandArt(props: r<BrandArtProps>) {
  const art: BrandArt = BRAND_ART[props.network];
  const pad = art.pad ?? 0;
  const span = BOX + 2 * pad;
  return (
    <View
      {...(props.label === true
        ? {
            accessible: true,
            accessibilityRole: "image",
            accessibilityLabel: networkLabel(props.network),
          }
        : HIDDEN)}
      style={[{ width: props.size, height: props.size }, props.layout]}
    >
      <Svg
        width={props.size}
        height={props.size}
        viewBox={`${-pad} ${-pad} ${span} ${span}`}
      >
        {art.gradient !== undefined && (
          <Defs>
            <RadialGradient
              id={GRADIENT_ID}
              cx={art.gradient.cx * BOX}
              cy={art.gradient.cy * BOX}
              r={art.gradient.r * BOX}
              gradientUnits="userSpaceOnUse"
            >
              {art.gradient.stops.map((stop) => (
                <Stop
                  key={stop.offset}
                  offset={stop.offset}
                  stopColor={stop.color}
                />
              ))}
            </RadialGradient>
          </Defs>
        )}
        {art.tile !== undefined && (
          <Rect
            width={BOX}
            height={BOX}
            rx={art.tile.radius}
            fill={`url(#${GRADIENT_ID})`}
          />
        )}
        {art.layers.map((layer: r<BrandLayer>) => (
          <Layer key={layer.d.slice(0, 16)} layer={layer} />
        ))}
      </Svg>
    </View>
  );
}
