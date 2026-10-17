import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { NETWORKS } from "../networks";
import { networkFill } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { Icon } from "./Icon";

/** An app tile on a list row: a rounded square, as the home screen draws an app. */
const SIZE = 44;
const RADIUS = 11;
const GLYPH = 22;

export type NetworkTileProps = {
  network: SourceNetwork;
};

/** The source network's colour tile with its generic glyph, never the real logo. Decoration beside the network's name. */
export function NetworkTile(props: r<NetworkTileProps>) {
  const theme = useTheme();
  return (
    <View
      {...HIDDEN}
      style={{
        width: SIZE,
        height: SIZE,
        borderRadius: RADIUS,
        backgroundColor: networkFill(theme, props.network),
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon
        name={NETWORKS[props.network].icon}
        size={GLYPH}
        color="fixedForeground"
      />
    </View>
  );
}
