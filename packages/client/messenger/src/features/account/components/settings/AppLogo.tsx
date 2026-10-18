import type { SourceNetwork } from "@common/contracts/source";
import { BrandLogo } from "../../../../ui/components/BrandLogo";
import { useTheme } from "../../../../ui/theme/useTheme";

/**
 * A linked app's real logo at the size of the other rows' tiles (C137), as the
 * Chat apps rows lead with it: the kit's `BrandLogo`, in the brand's own
 * colours. Decoration: the row's title names the app.
 */
export function AppLogo(props: r<{ network: SourceNetwork }>) {
  const theme = useTheme();
  return <BrandLogo network={props.network} size={theme.size.iconTile} />;
}
