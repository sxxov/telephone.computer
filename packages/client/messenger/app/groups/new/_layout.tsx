import { FlowStack } from "@/ui";
import { FLOW_SCREENS } from "@/features/groups/steps";

/** The new Space flow's own stack: each step's route with its title, under the platform's bar (ui.md 3.9). */
export default function NewSpaceLayout() {
  return <FlowStack routes={FLOW_SCREENS} />;
}

// A step opened without the screens before it (a restored route) still has the welcome under it.
export const unstable_settings = { initialRouteName: "index" };
