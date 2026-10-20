import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { networkLabel } from "../../lib/network";
import type { TokenName } from "../theme/theme";
import { useTheme } from "../theme/useTheme";
import { HIDDEN } from "./a11y";
import { BrandLogo } from "./BrandLogo";

/** The ring around the badge. */
const RING = 2;

export type NetworkBadgeProps = {
  network: SourceNetwork;
  /** The colour behind the avatar: the ring takes it so the badge reads as cut out. */
  ring?: TokenName;
  /** The surrounding row already names the network. */
  decorative?: boolean;
};

/**
 * @deprecated The kit's `NetworkBadge` (`src/ui/identity`, UL-15), or
 * `Avatar badge` at an avatar's corner. Kept until the screen cards move its
 * users.
 *
 * The source app's real logo (C137), small, in a ring of the colour behind
 * it, at an avatar's corner.
 */
export function NetworkBadge(props: r<NetworkBadgeProps>) {
  const theme = useTheme();
  const size = theme.size.networkBadge;
  return (
    <View
      {...(props.decorative === true
        ? HIDDEN
        : {
            accessible: true,
            accessibilityRole: "image",
            accessibilityLabel: networkLabel(props.network),
          })}
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        padding: RING,
        backgroundColor: theme.tokens[props.ring ?? "backgroundList"],
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <BrandLogo network={props.network} size={size - 2 * RING} />
    </View>
  );
}
