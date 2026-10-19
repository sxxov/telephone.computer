import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { BrandLogo } from "../../../ui/components/BrandLogo";
import { ArtFrame, Rings, useArtScale } from "../../auth/components/ArtParts";

/** The middle of the 350 by 280 picture, where the rings are centred. */
const MIDDLE = { x: 175, y: 140 };
const LOGO = 96;

/**
 * A linked app's picture, on the page that says it is linked (WhatsApp,
 * Instagram, Messenger): the app's real logo (the kit's `BrandLogo`, C137),
 * exactly in the middle of soft neutral rings, with nothing hung off one
 * side to pull it off centre (DR-04, `2039c9e4`, `89a08cbc`, `3f6b7e14`).
 * The rings are the same neutral as the other first-run pictures: brand
 * colour is only in the logo (C135, ui.md 1.10). Scaled to the width;
 * decoration. It stays with the first run's other
 * pictures (`ArtParts`), which are page art, not kit pieces.
 */
export function LinkedArt(props: r<{ network: SourceNetwork }>) {
  const scale = useArtScale();
  const size = LOGO * scale;
  return (
    <ArtFrame>
      <Rings fill="tint" />
      <View
        style={{
          position: "absolute",
          left: MIDDLE.x * scale - size / 2,
          top: MIDDLE.y * scale - size / 2,
        }}
      >
        <BrandLogo network={props.network} size={size} />
      </View>
    </ArtFrame>
  );
}
