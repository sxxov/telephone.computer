import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { Icon } from "../../../ui/components/Icon";
import { NETWORKS } from "../../../ui/networks";
import { withAlpha } from "../../../ui/theme/color";
import { useTheme } from "../../../ui/theme/useTheme";

/** The linked app's picture: soft rings round its mark, with a check badge. A 350 by 280 box; decoration. */
export function LinkedArt(props: r<{ network: SourceNetwork }>) {
  const theme = useTheme();
  const color = theme.colors.network[props.network];
  const rings = [
    { left: 40, top: 5, size: 270, alpha: 0.05 },
    { left: 75, top: 40, size: 200, alpha: 0.07 },
    { left: 107, top: 72, size: 136, alpha: 0.09 },
  ];
  return (
    <View style={{ width: 350, height: 280 }}>
      {rings.map((ring: r<(typeof rings)[number]>) => (
        <View
          key={ring.size}
          style={{
            position: "absolute",
            left: ring.left,
            top: ring.top,
            width: ring.size,
            height: ring.size,
            borderRadius: ring.size / 2,
            backgroundColor: withAlpha(color, ring.alpha),
          }}
        />
      ))}
      <View
        style={{
          position: "absolute",
          left: 127,
          top: 92,
          width: 96,
          height: 96,
          borderRadius: 26,
          backgroundColor: color,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name={NETWORKS[props.network].icon} size={48} color="onTint" />
        <View
          style={{
            position: "absolute",
            right: -10,
            bottom: -10,
            width: 40,
            height: 40,
            borderRadius: 20,
            backgroundColor: theme.colors.tint,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="check" size={22} color="onTint" />
        </View>
      </View>
    </View>
  );
}
