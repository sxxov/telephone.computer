import { StorePlanId } from "@common/contracts/plans";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { changeAvailability } from "../../billing/change-state";
import { changeText } from "../../billing/text";
import { useManageSubscription } from "../../billing/useManageSubscription";
import { useSpaceSubscription } from "../../billing/useSpaceSubscription";
import { useStoreBilling } from "../../billing/useStoreBilling";
import { usePaidAccount, usePaidGroupOf } from "../api";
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
  const paid = usePaidAccount();
  const billing = useStoreBilling(paid);
  // A Space funded outside this phone's store (a pilot, an operator) still has a plan: it is the one marked current (AD0-79).
  const funded = usePaidGroupOf(paid, groupId).group?.plan;
  const groupPlan = StorePlanId.allows(funded) ? funded : null;
  const { loading, subscription } = useSpaceSubscription(groupId);
  const contact = useContactEnterprise();
  const manage = useManageSubscription(billing.platform, subscription);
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
      current={subscription?.plan ?? groupPlan}
      mode={mode}
      note={message.note}
      status={message.status}
      platform={billing.platform}
      onManage={manage}
      onContact={contact}
    />
  );
}
