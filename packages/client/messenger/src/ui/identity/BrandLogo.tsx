import type { SourceNetwork } from "@common/contracts/source";
import { BrandLogo as Logo } from "../components/BrandLogo";
import { useTheme } from "../theme/useTheme";

export type BrandLogoProps = {
  network: SourceNetwork;
  /** `inline` beside text, `row` leading a row, `hero` heading a page. */
  size: "inline" | "row" | "hero";
  /** Leave it out of what a screen reader says, when the text beside it names the network. */
  decorative?: boolean;
};

/** A linked app's own logo in its own colours. Stub: today's logo at the size role. */
export function BrandLogo(props: r<BrandLogoProps>) {
  const theme = useTheme();
  const size =
    props.size === "inline"
      ? theme.size.icon.inline.glyph
      : theme.size.tile[props.size];
  return (
    <Logo
      network={props.network}
      size={size}
      label={props.decorative !== true}
    />
  );
}
