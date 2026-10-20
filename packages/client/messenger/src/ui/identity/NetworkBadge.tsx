import type { SourceNetwork } from "@common/contracts/source";
import { NetworkBadge as Mark } from "../components/NetworkBadge";

export type NetworkBadgeProps = {
  network: SourceNetwork;
  /** Leave it out of what a screen reader says, when the text beside it names the network. */
  decorative?: boolean;
};

/** A network's small logo on a ring, for an avatar's corner. Stub: today's badge; UL-15 owns it. */
export function NetworkBadge(props: r<NetworkBadgeProps>) {
  return (
    <Mark
      network={props.network}
      {...(props.decorative === undefined
        ? {}
        : { decorative: props.decorative })}
    />
  );
}
