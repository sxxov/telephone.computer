import type { StoreName } from "@common/contracts/http/billing";
import { platformText, type PlatformName } from "./text";

/** The store a phone buys from: the App Store on iOS, Google Play on Android. */
export function storeOf(platform: PlatformName): StoreName {
  return platformText({ ios: "app_store", android: "google_play" }, platform);
}

/** The store as a person names it. */
export function storeLabel(platform: PlatformName): string {
  return platformText({ ios: "App Store", android: "Google Play" }, platform);
}
