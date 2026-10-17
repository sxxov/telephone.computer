import { useLocalSearchParams } from "expo-router";
import * as Sentry from "@sentry/react-native";
import { Linking } from "react-native";
import { useSpacePlan } from "../../billing/useSpacePlan";
import { useStoreBilling } from "../../billing/useStoreBilling";
import { usePaidAccount } from "../api";
import { ChangePlanView } from "../components/flow/ChangePlanView";
import { useContactEnterprise } from "../hooks/useContactEnterprise";
import { manageSubscriptionsUrl } from "../plans";

/**
 * `plans?groupId=…`: the plans of an existing Space, opened by Upgrade (C134), with the plan it has now marked
 * and the way to change it in the store.
 */
export function ChangePlanScreen() {
  const params = useLocalSearchParams<{ groupId?: string }>();
  const billing = useStoreBilling(usePaidAccount());
  const current = useSpacePlan(params.groupId ?? "");
  const contact = useContactEnterprise();
  return (
    <ChangePlanView
      plans={billing.plans}
      current={current}
      onManage={() => {
        Linking.openURL(manageSubscriptionsUrl(billing.platform)).catch(
          (error: unknown) => Sentry.captureException(error),
        );
      }}
      onContact={contact}
    />
  );
}
