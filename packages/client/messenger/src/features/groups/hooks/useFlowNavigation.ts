import { useRouter } from "expo-router";
import { FLOW_ROUTES, nextRoute, previousStep, type FlowStep } from "../steps";
import { resetDraft } from "./useGroupDraft";

/**
 * Where a step of the new Space flow goes. `back` returns to the screen
 * before; when the flow was opened on this step (a restored screen has no
 * history), it goes to the step before instead, or to Chats.
 */
export function useFlowNavigation(step: FlowStep) {
  const router = useRouter();
  return {
    next: () => {
      const route = nextRoute(step);
      if (route !== null) router.push(route);
    },
    back: () => {
      if (router.canGoBack()) {
        router.back();
        return;
      }
      const before = previousStep(step);
      router.replace(before === null ? "/chats" : FLOW_ROUTES[before]);
    },
    /** Leaves the flow for Chats, forgetting what was chosen. */
    leave: () => {
      resetDraft();
      router.dismissTo("/chats");
    },
  };
}
