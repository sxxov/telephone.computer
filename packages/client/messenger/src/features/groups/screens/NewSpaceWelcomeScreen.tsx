import { useEffect } from "react";
import { WelcomeView } from "../components/flow/WelcomeView";
import { useFlowNavigation } from "../hooks/useFlowNavigation";
import { resetDraft } from "../hooks/useGroupDraft";

/**
 * Step 0 of the new Space flow: what a Space is. Opening the flow starts it
 * clean: a Space is always a new one (C46), never a try carried over from an
 * earlier flow.
 */
export function NewSpaceWelcomeScreen() {
  const nav = useFlowNavigation("welcome");
  useEffect(() => {
    resetDraft();
  }, []);
  return <WelcomeView onClose={nav.leave} onContinue={nav.next} />;
}
