import { useRouter } from "expo-router";
import { nextRoute, type FlowStep } from "../steps";
import { resetDraft } from "./useGroupDraft";

/**
 * Where a step of the new Space flow goes. Going back is the native stack's
 * (the bar's back button and the edge swipe), so the flow only goes on or
 * leaves.
 */
export function useFlowNavigation(step: FlowStep) {
  const router = useRouter();
  return {
    next: () => {
      const route = nextRoute(step);
      if (route !== null) router.push(route);
    },
    /** Leaves the flow for Chats, forgetting what was chosen. */
    leave: () => {
      resetDraft();
      router.dismissTo("/chats");
    },
  };
}
