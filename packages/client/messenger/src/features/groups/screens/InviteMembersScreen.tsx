import { InviteView } from "../components/flow/InviteView";
import { useFlowNavigation } from "../hooks/useFlowNavigation";
import { useInviteDraft } from "../hooks/useInviteDraft";

/** Step 3 of the new Space flow: who to invite (C137), from the draft (`useInviteDraft`). */
export function InviteMembersScreen() {
  const nav = useFlowNavigation("invite");
  return (
    <InviteView {...useInviteDraft()} onSkip={nav.next} onContinue={nav.next} />
  );
}
