import * as Sentry from "@sentry/react-native";
import Constants from "expo-constants";
import { useMemo } from "react";
import { Linking } from "react-native";
import { createExpoIapManage } from "./expo-iap-store";
import { manageSubscription, playSku } from "./manage";
import type { SpaceSubscription } from "./useSpaceSubscription";

/**
 * The press that opens the store's own page for a Space's subscription, where it is cancelled or its payment is
 * updated (`manageSubscription`): StoreKit's sheet on iOS, the slot's subscription in Play on Android. The store's
 * module, the system's links and the error report are wired here, so a screen only hands it on.
 */
export function useManageSubscription(
  platform: "ios" | "android",
  subscription: r<SpaceSubscription> | null,
): () => void {
  const port = useMemo(() => createExpoIapManage(), []);
  return () => {
    void manageSubscription(
      {
        platform,
        port,
        linking: Linking,
        report: (error: unknown) => Sentry.captureException(error),
      },
      {
        // Android opens the slot's subscription in Play; an App Store subscription has no page there.
        sku: playSku(subscription),
        packageName: Constants.expoConfig?.android?.package ?? null,
      },
    );
  };
}
