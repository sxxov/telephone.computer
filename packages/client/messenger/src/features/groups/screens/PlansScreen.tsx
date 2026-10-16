import { useRouter } from "expo-router";
import { useState } from "react";
import { PlansView } from "../components/flow/PlansView";
import { useSubscribe } from "../hooks/useSubscribe";
import { FLOW_ROUTES } from "../steps";
import type { Period, PlanKey } from "../plans";

/** All Plans: the period and plan to continue with. */
export function PlansScreen() {
  const router = useRouter();
  const subscribe = useSubscribe();
  const [period, setPeriod] = useState<Period>("monthly");
  const [plan, setPlan] = useState<PlanKey>("space");
  const [restored, setRestored] = useState(false);
  const [legal, setLegal] = useState<"terms" | "privacy" | null>(null);
  return (
    <PlansView
      period={period}
      onPeriod={setPeriod}
      plan={plan}
      onPlan={setPlan}
      onBack={() =>
        router.canGoBack() ? router.back() : router.replace(FLOW_ROUTES.plan)
      }
      onContinue={subscribe.subscribe}
      subscribing={subscribe.subscribing}
      canContinue={subscribe.canSubscribe}
      status={subscribe.status}
      // Billing is not built (P3-19): there is never an earlier purchase.
      onRestore={() => setRestored(true)}
      restored={restored}
      legal={legal}
      onLegal={setLegal}
    />
  );
}
