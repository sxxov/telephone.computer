import { ConnectorRuntime } from "../../modules/connector-runtime";
import { createPlatformBridge } from "./bridge";
import { createReadModel } from "./read-model";

/** The read model this build reads through the connector runtime module. */
export const appReadModel = createReadModel(ConnectorRuntime);

/** Platform calls this build answers in Swift or Kotlin, with no connector open. */
export const appPlatform = createPlatformBridge(ConnectorRuntime);
