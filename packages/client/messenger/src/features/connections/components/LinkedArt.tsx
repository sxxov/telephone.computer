import type { SourceNetwork } from "@common/contracts/source";
import { Art } from "../../../ui";

const { AppLogo, ArtFrame, Rings } = Art;

/**
 * A linked app's picture, on the page that says it is linked (WhatsApp,
 * Instagram, Messenger): the app's real logo (C137), 96 across, exactly in
 * the middle of the soft neutral rings (centred on 175 by 140 of the 350 by
 * 280 design), with nothing hung off one side to pull it off centre (DR-04).
 * Brand colour is only in the logo (C135). Decoration, from the kit's
 * illustration parts.
 */
export function LinkedArt(props: r<{ network: SourceNetwork }>) {
  return (
    <ArtFrame>
      <Rings fill="tint" />
      <AppLogo
        place={{ left: 127, top: 92 }}
        network={props.network}
        size={96}
      />
    </ArtFrame>
  );
}
