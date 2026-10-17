import type { StorePlanId } from "@common/contracts/plans";
import * as Sentry from "@sentry/react-native";
import Constants from "expo-constants";
import { useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { Linking } from "react-native";
import { changeAvailability } from "../../billing/change-state";
import { createExpoIapManage } from "../../billing/expo-iap-store";
import { manageSubscription, playSku } from "../../billing/manage";
import { changeText } from "../../billing/text";
import { useSpaceSubscription } from "../../billing/useSpaceSubscription";
import { useStoreBilling } from "../../billing/useStoreBilling";
import { usePaidAccount } from "../api";
import {
  ChangePlanView,
  type ChangePlanMode,
} from "../components/flow/ChangePlanView";
import { useContactEnterprise } from "../hooks/useContactEnterprise";
import { renewalDay } from "../plans";
import { errorText } from "../text";

/**
 * `plans?groupId=…`: the plans of an existing Space, opened by Upgrade (C134), with the plan it has now marked.
 * Every other plan can be switched to in the store's own sheet, an upgrade at once and a downgrade at the renewal,
 * which shows until it happens (BP-07). Cancelling and the payment method stay in the store's own subscription page.
 */
export function ChangePlanScreen() {
  const params = useLocalSearchParams<{ groupId?: string }>();
  const groupId = params.groupId ?? "";
  const billing = useStoreBilling(usePaidAccount());
  const { loading, subscription } = useSpaceSubscription(groupId);
  const contact = useContactEnterprise();
  const port = useMemo(() => createExpoIapManage(), []);
  const [message, setMessage] = useState({ note: "", status: "" });
  const availability = changeAvailability({
    loading,
    subscription,
    storeName: billing.storeName,
    pilot: billing.mode === "pilot",
    now: Date.now(),
  });
  const change = async (plan: StorePlanId) => {
    setMessage({ note: "", status: "" });
    try {
      setMessage(
        changeText(await billing.change({ groupId, plan }), billing.platform),
      );
    } catch (error) {
      setMessage({ note: "", status: errorText(error) });
    }
  };
  const mode: ChangePlanMode =
    availability.kind === "store"
      ? {
          kind: "store",
          changes: {
            renews: renewalDay(subscription?.accessUntil ?? 0),
            pending: availability.pending?.plan ?? null,
            busy: billing.busy,
            onChange: (plan) => void change(plan),
          },
        }
      : availability;
  return (
    <ChangePlanView
      plans={billing.plans}
      current={subscription?.plan ?? null}
      mode={mode}
      note={message.note}
      status={message.status}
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
