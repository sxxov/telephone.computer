import { ConnectorRuntime } from "../../modules/connector-runtime";
import { createPlatformBridge } from "./bridge";
import { subscribePairingGuideChange } from "./pairing-guide";
import { createReadModel } from "./read-model";

/** The read model this build reads through the connector runtime module. */
export const appReadModel = createReadModel(ConnectorRuntime);

/** Platform calls this build answers in Swift or Kotlin, with no connector open. */
export const appPlatform = createPlatformBridge(ConnectorRuntime);

/** Android's guide window reporting its own state, while the pairing page is open. */
export const appPairingGuide = (
  listener: Parameters<typeof subscribePairingGuideChange>[1],
) => subscribePairingGuideChange(ConnectorRuntime, listener);
