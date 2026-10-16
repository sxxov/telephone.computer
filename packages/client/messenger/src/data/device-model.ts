import { DEVICE_MODEL_MAX_LENGTH } from "@common/contracts/limits";

/** What the app needs of React Native's `Platform` to name the phone. */
type PlatformInfo = {
  readonly OS: string;
  readonly constants: r<Record<string, unknown>>;
};

/**
 * The phone's model as the app reports it when it registers (M13): the model
 * Android states ("Pixel 8"). iOS gives React Native no model, so an iPhone
 * reports none and is listed as a phone added on a date until a native call
 * names it. Null when there is none to send.
 */
export function deviceModel(platform: r<PlatformInfo>): string | null {
  if (platform.OS !== "android") return null;
  const model = platform.constants.Model;
  if (typeof model !== "string") return null;
  const named = model.trim().slice(0, DEVICE_MODEL_MAX_LENGTH).trim();
  return named === "" ? null : named;
}
