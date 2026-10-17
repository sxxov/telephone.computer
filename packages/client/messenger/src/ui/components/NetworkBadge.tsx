import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { NETWORKS } from "../networks";
import { networkFill, type TokenName } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { Icon } from "./Icon";

/** The ring around the badge, and the glyph inside it. */
const RING = 2;
const GLYPH = 9;

export type NetworkBadgeProps = {
  network: SourceNetwork;
  /** The colour behind the avatar: the ring takes it so the badge reads as cut out. */
  ring?: TokenName;
  /** The surrounding row already names the network. */
  decorative?: boolean;
};

/** The source network's mark: a coloured circle with a generic glyph. */
export function NetworkBadge(props: r<NetworkBadgeProps>) {
  const theme = useTheme();
  const meta = NETWORKS[props.network];
  const size = theme.size.networkBadge;
  return (
    <View
      {...(props.decorative === true
        ? HIDDEN
        : {
            accessible: true,
            accessibilityRole: "image",
            accessibilityLabel: meta.label,
          })}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        padding: RING,
        backgroundColor: theme.tokens[props.ring ?? "backgroundList"],
      }}
    >
      <View
        style={{
          flex: 1,
          borderRadius: (size - 2 * RING) / 2,
          backgroundColor: networkFill(theme, props.network),
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name={meta.icon} size={GLYPH} color="fixedForeground" />
      </View>
    </View>
  );
}
