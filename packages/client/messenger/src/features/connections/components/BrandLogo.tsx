import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import { HIDDEN } from "../../../ui/components/a11y";
import type { Layout } from "../../../ui/components/layout";
import { NETWORKS } from "../../../ui/networks";
import { networkFill, type Theme } from "../../../ui/theme/theme";
import { useTheme } from "../../../ui/theme/useTheme";

// The linked apps' own logos (C137: an exception to the symbol rule), drawn as
// vector art on a 24 by 24 grid: WhatsApp's speech bubble with the handset,
// Instagram's camera in its rounded square, and Messenger's bubble with the
// bolt. The shapes are the brands'; the fills are the network tokens the app
// already has (tokens.ts), so no colour is written here.
//
// A stand-in for the kit's brand-logo component (DR-01): the first-run screens
// draw linked apps with this until that lands, and then swap it out.

/** WhatsApp's bubble: its outline, filled behind the glyph, and the outer edge of the ring. */
const WHATSAPP_BUBBLE =
  "M20.464 3.488A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z";

/** WhatsApp's handset and the ring round it, drawn over the bubble. */
const WHATSAPP_GLYPH =
  "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884M20.464 3.488A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413Z";

/** Messenger's bubble. */
const MESSENGER_BUBBLE =
  "M.001 11.639C.001 4.949 5.241 0 12.001 0S24 4.95 24 11.639c0 6.689-5.24 11.638-12 11.638-1.21 0-2.38-.16-3.47-.46a.96.96 0 0 0-.64.05l-2.39 1.05a.96.96 0 0 1-1.35-.85l-.07-2.14a.97.97 0 0 0-.32-.68A11.39 11.389 0 0 1 .002 11.64z";

/** Messenger's bolt, drawn over the bubble. */
const MESSENGER_BOLT =
  "M8.321 9.449l-3.52 5.6c-.35.53.32 1.139.82.75l3.79-2.87c.26-.2.6-.2.87 0l2.8 2.1c.84.63 2.04.4 2.6-.48l3.52-5.6c.35-.53-.32-1.13-.82-.75l-3.79 2.87c-.25.2-.6.2-.86 0l-2.8-2.1a1.8 1.8 0 0 0-2.61.48z";

/** How much bigger than the ring WhatsApp's bubble is drawn, so the brand's green edge shows round the white ring. */
const WHATSAPP_EDGE = 1.08;

/** WhatsApp's art is drawn a point inside its box, so the green edge is not cut off. */
const WHATSAPP_BOX = "-1 -1 26 26";
const BOX = "0 0 24 24";

function Art(props: r<{ network: SourceNetwork; theme: Theme }>) {
  const fill = networkFill(props.theme, props.network);
  const glyph = props.theme.tokens.fixedForeground;
  switch (props.network) {
    case "whatsapp":
      return (
        <>
          <Path
            d={WHATSAPP_BUBBLE}
            fill={fill}
            scale={WHATSAPP_EDGE}
            origin={[12, 12]}
          />
          <Path d={WHATSAPP_GLYPH} fill={glyph} />
        </>
      );
    case "instagram":
      return (
        <>
          <Rect x={0} y={0} width={24} height={24} rx={6} fill={fill} />
          <Rect
            x={5}
            y={5}
            width={14}
            height={14}
            rx={4}
            fill="none"
            stroke={glyph}
            strokeWidth={1.8}
          />
          <Circle
            cx={12}
            cy={12}
            r={3.3}
            fill="none"
            stroke={glyph}
            strokeWidth={1.8}
          />
          <Circle cx={16.1} cy={7.9} r={1.05} fill={glyph} />
        </>
      );
    case "facebook_messenger":
      return (
        <>
          <Path d={MESSENGER_BUBBLE} fill={fill} />
          <Path d={MESSENGER_BOLT} fill={glyph} />
        </>
      );
  }
}

export type BrandLogoProps = {
  network: SourceNetwork;
  /** The drawn width and height in points. */
  size: number;
  /**
   * Shown alone, the logo names its app to a screen reader; beside the app's
   * name (a list row) it is decoration and says nothing.
   */
  labelled?: boolean;
  layout?: Layout | undefined;
};

/** A linked app's real logo (C137), as vector art at any size. */
export function BrandLogo(props: r<BrandLogoProps>) {
  const theme = useTheme();
  const box = props.network === "whatsapp" ? WHATSAPP_BOX : BOX;
  return (
    <View
      {...(props.labelled === true
        ? {
            accessible: true,
            accessibilityRole: "image" as const,
            accessibilityLabel: NETWORKS[props.network].label,
          }
        : HIDDEN)}
      style={[{ width: props.size, height: props.size }, props.layout]}
    >
      <Svg {...HIDDEN} width={props.size} height={props.size} viewBox={box}>
        <Art network={props.network} theme={theme} />
      </Svg>
    </View>
  );
}
