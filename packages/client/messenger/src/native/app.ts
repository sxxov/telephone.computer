import { ConnectorRuntime } from "../../modules/connector-runtime";
import { createReadModel } from "./read-model";

/** The read model this build reads through the connector runtime module. */
export const appReadModel = createReadModel(ConnectorRuntime);
