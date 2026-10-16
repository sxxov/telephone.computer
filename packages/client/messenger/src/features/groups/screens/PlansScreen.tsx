import { useRouter } from "expo-router";
import { useState } from "react";
import { PlansView } from "../components/flow/PlansView";
import { useSubscribe } from "../hooks/useSubscribe";
import { FLOW_ROUTES } from "../steps";
import type { Period, PlanKey } from "../plans";

/** All Plans: the period and plan to continue with. */
export function PlansScreen() {
  const router = useRouter();
  const [period, setPeriod] = useState<Period>("monthly");
  const [plan, setPlan] = useState<PlanKey>("space");
  const subscribe = useSubscribe({ plan, period });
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
      onRestore={subscribe.restore}
      note={subscribe.note}
      legal={legal}
      onLegal={setLegal}
    />
  );
}
