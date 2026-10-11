import { type } from "arktype";

export const APP_VERSION_HEADER = "x-telephone-computer-app-version";

export const UpgradeRequired = type({
  "+": "reject",
  kind: "'upgrade_required'",
  minVersion: "string",
});
export type UpgradeRequired = typeof UpgradeRequired.infer;
