import { View } from "react-native";
import { ArtFrame, Rings, useArtScale } from "../../auth/components/ArtParts";
import { WhatsAppLogo } from "./WhatsAppLogo";

/** The middle of the 350 by 280 picture, where the rings are centred. */
const MIDDLE = { x: 175, y: 140 };
const LOGO = 96;

/**
 * The linked WhatsApp page's picture (DR-04, `2039c9e4`, `89a08cbc`,
 * `3f6b7e14`): the WhatsApp logo in a circle, exactly in the middle of its soft
 * rings, with nothing hung off one side to pull it off centre. Scaled to the
 * width; decoration.
 */
export function WhatsAppLinkedArt() {
  const scale = useArtScale();
  const size = LOGO * scale;
  return (
    <ArtFrame>
      <Rings fill="whatsapp" />
      <View
        style={{
          position: "absolute",
          left: MIDDLE.x * scale - size / 2,
          top: MIDDLE.y * scale - size / 2,
        }}
      >
        <WhatsAppLogo size={size} />
      </View>
    </ArtFrame>
  );
}
