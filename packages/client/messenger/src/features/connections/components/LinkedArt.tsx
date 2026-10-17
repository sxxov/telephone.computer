import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { NETWORKS } from "../../../ui/networks";
import { networkFill } from "../../../ui/theme/theme";
import { useTheme } from "../../../ui/theme/useTheme";
import { ArtFrame, Rings, useArtScale } from "../../auth/components/ArtParts";

/** The linked app's picture: soft rings round its mark, with a check badge. Scaled to the width; decoration. */
export function LinkedArt(props: r<{ network: SourceNetwork }>) {
  const theme = useTheme();
  const scale = useArtScale();
  const size = (points: number) => points * scale;
  return (
    <ArtFrame>
      <Rings fill={props.network} />
      <View
        style={{
          position: "absolute",
          left: size(127),
          top: size(92),
          width: size(96),
          height: size(96),
          borderRadius: size(26),
          backgroundColor: networkFill(theme, props.network),
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon
          name={NETWORKS[props.network].icon}
          size={Math.round(size(48))}
          color="fixedForeground"
        />
        <View
          style={{
            position: "absolute",
            right: -size(10),
            bottom: -size(10),
            width: size(40),
            height: size(40),
            borderRadius: size(20),
            backgroundColor: theme.tokens.primary,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon
            name="check"
            size={Math.round(size(22))}
            color="primaryForeground"
          />
        </View>
      </View>
    </ArtFrame>
  );
}
