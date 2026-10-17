import * as Sentry from "@sentry/react-native";
import Constants from "expo-constants";
import { useLocalSearchParams } from "expo-router";
import { useMemo } from "react";
import { Linking } from "react-native";
import { createExpoIapManage } from "../../billing/expo-iap-store";
import { manageSubscription, playSku } from "../../billing/manage";
import { useSpaceSubscription } from "../../billing/useSpaceSubscription";
import { useStoreBilling } from "../../billing/useStoreBilling";
import { usePaidAccount } from "../api";
import { ChangePlanView } from "../components/flow/ChangePlanView";
import { useContactEnterprise } from "../hooks/useContactEnterprise";

/**
 * `plans?groupId=…`: the plans of an existing Space, opened by Upgrade (C134), with the plan it has now marked
 * and the way to change it, which is the store's own subscription management (BP-07 buys the change in the app).
 */
export function ChangePlanScreen() {
  const params = useLocalSearchParams<{ groupId?: string }>();
  const billing = useStoreBilling(usePaidAccount());
  const subscription = useSpaceSubscription(params.groupId ?? "");
  const contact = useContactEnterprise();
  const port = useMemo(() => createExpoIapManage(), []);
  return (
    <ChangePlanView
      plans={billing.plans}
      current={subscription?.plan ?? null}
      onManage={() => {
        void manageSubscription(
          {
            platform: billing.platform,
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
      }}
      onContact={contact}
    />
  );
}
