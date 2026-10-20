import type { SourceNetwork } from "@common/contracts/source";
import { View } from "react-native";
import { networkLabel } from "../../lib/network";
import { HIDDEN } from "../components/a11y";
import { marks } from "../theme/marks";
import { useTheme } from "../theme/useTheme";
import { NetworkMark } from "./corner";

export type NetworkBadgeProps = {
  network: SourceNetwork;
  /** Leave it out of what a screen reader says, when the text beside it names the network. */
  decorative?: boolean;
};

/**
 * A linked app's real logo (C137), small (ui.md 1.8's 16 px), on a ring of
 * the colour behind it. An avatar draws it at its own corner (`Avatar badge`),
 * sized to the avatar; this is the badge on its own.
 */
export function NetworkBadge(props: r<NetworkBadgeProps>) {
  const theme = useTheme();
  const badge = marks(theme).networkBadge;
  return (
    <View
      {...(props.decorative === true
        ? HIDDEN
        : {
            accessible: true,
            accessibilityRole: "image",
            accessibilityLabel: networkLabel(props.network),
          })}
    >
      <NetworkMark
        network={props.network}
        size={badge.size}
        logo={badge.logo}
      />
    </View>
  );
}
