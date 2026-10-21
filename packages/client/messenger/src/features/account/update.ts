import * as Sentry from "@sentry/react-native";
import Constants from "expo-constants";
import { Linking } from "react-native";
import { PLATFORM } from "../../lib/platform/platform";
import { storeListingUrl } from "./store-listing";

/** This build's store listing; the settings are read by name so the bundler can embed them. */
export const STORE_URL = storeListingUrl(
  PLATFORM === "ios"
    ? process.env.EXPO_PUBLIC_STORE_URL_IOS
    : process.env.EXPO_PUBLIC_STORE_URL_ANDROID,
);

/** This build's version, as the update screen names it. */
export const APP_VERSION = Constants.expoConfig?.version ?? "unknown";

/** Opens the store listing: true once it opened, false (reported) when it could not. */
export function openStore(url: string): Promise<boolean> {
  return Linking.openURL(url).then(
    () => true,
    (error: unknown) => {
      Sentry.captureException(error);
      return false;
    },
  );
}
