import type { StorePlanId } from "@common/contracts/plans";
import { useState } from "react";
import { PlansView } from "../components/flow/PlansView";
import { useContactEnterprise } from "../hooks/useContactEnterprise";
import { useSubscribe } from "../hooks/useSubscribe";
import { DEFAULT_PLAN } from "../plans";

/** All Plans: the plan to continue with. */
export function PlansScreen() {
  const [plan, setPlan] = useState<StorePlanId>(DEFAULT_PLAN);
  const subscribe = useSubscribe(plan);
  const [legal, setLegal] = useState<"terms" | "privacy" | null>(null);
  const contact = useContactEnterprise();
  return (
    <PlansView
      plans={subscribe.plans}
      plan={plan}
      onPlan={setPlan}
      onContinue={subscribe.subscribe}
      subscribing={subscribe.subscribing}
      stuck={subscribe.stuck}
      canContinue={subscribe.canSubscribe}
      status={subscribe.status}
      onRestore={subscribe.restore}
      note={subscribe.note}
      legal={legal}
      onLegal={setLegal}
      onContact={contact}
    />
  );
}
