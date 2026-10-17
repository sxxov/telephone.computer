import { useRouter } from "expo-router";
import { SubscriptionView } from "../components/flow/SubscriptionView";
import { chatsSummary } from "../draft";
import { iconLook } from "../icon";
import { useFlowNavigation } from "../hooks/useFlowNavigation";
import { useGroupDraft } from "../hooks/useGroupDraft";
import { useSubscribe } from "../hooks/useSubscribe";
import { DEFAULT_PLAN, offerFor } from "../plans";
import { FLOW_ROUTES } from "../steps";

/** Step 4 of the new Space flow: the plan, and Subscribe. */
export function SubscriptionScreen() {
  const router = useRouter();
  const nav = useFlowNavigation("plan");
  const draft = useGroupDraft();
  const subscribe = useSubscribe();
  return (
    <SubscriptionView
      name={draft.name.trim() === "" ? "Your Space" : draft.name.trim()}
      icon={iconLook(draft.icon)}
      chats={chatsSummary(draft)}
      plan={offerFor(subscribe.plans, DEFAULT_PLAN)}
      onNotNow={nav.leave}
      onPlans={() => router.push(FLOW_ROUTES.plans)}
      onSubscribe={subscribe.subscribe}
      subscribing={subscribe.subscribing}
      stuck={subscribe.stuck}
      canSubscribe={subscribe.canSubscribe}
      status={subscribe.status}
      onRestore={subscribe.restore}
      note={subscribe.note}
    />
  );
}
