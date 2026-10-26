import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { networkLabel } from "../../lib/network";
import { HIDDEN } from "../primitives/a11y";
import { useGlyphBox } from "../primitives/iconSize";
import { BrandArt as Art } from "./art/BrandArt";
import { useTheme } from "../theme/useTheme";

export type BrandLogoProps = {
  network: SourceNetwork;
  /** `inline` beside text (1em of body words), `row` leading a row, `hero` heading a page. */
  size: "inline" | "row" | "hero";
  /** Leave it out of what a screen reader says, when the text beside it names the network. */
  decorative?: boolean;
};

/**
 * A linked app's own logo in its own colours (C137), at a size role: beside
 * text at the body icon's size, leading a row at the row tile's size (the
 * place a symbol's tile takes), heading a page at the hero tile's size.
 */
export function BrandLogo(props: r<BrandLogoProps>) {
  const theme = useTheme();
  const beside = useGlyphBox("body");
  const size = props.size === "inline" ? beside : theme.size.tile[props.size];
  return (
    <View
      {...(props.decorative === true
        ? HIDDEN
        : {
            accessible: true,
            accessibilityRole: "image",
            accessibilityLabel: networkLabel(props.network),
          })}
    >
      <Art network={props.network} size={size} />
    </View>
  );
}
