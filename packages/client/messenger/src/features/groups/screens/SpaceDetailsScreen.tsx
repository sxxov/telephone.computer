import { useEffect } from "react";
import { usePaidAccount, usePendingCreation } from "../api";
import { DetailsView } from "../components/flow/DetailsView";
import { canContinueFromDetails } from "../draft";
import { chooseIcon } from "../icon";
import { useFlowNavigation } from "../hooks/useFlowNavigation";
import { updateDraft, useGroupDraft } from "../hooks/useGroupDraft";

/** Step 2 of the new Space flow: the Space's icon and name. */
export function SpaceDetailsScreen() {
  const nav = useFlowNavigation("details");
  const draft = useGroupDraft();
  const paid = usePaidAccount();
  const pending = usePendingCreation(
    paid.kind === "ready" ? paid.account : null,
  );
  const pendingName = pending.data?.name ?? null;
  // A creation the server has not confirmed is sent again as it was, so its
  // name is the one the draft shows.
  useEffect(() => {
    if (pendingName !== null && draft.name !== pendingName)
      updateDraft((now) => ({ ...now, name: pendingName }));
  }, [pendingName, draft.name]);
  return (
    <DetailsView
      name={draft.name}
      onName={(name: string) => updateDraft((now) => ({ ...now, name }))}
      icon={draft.icon}
      onIcon={(choice) =>
        chooseIcon(choice, (icon) => updateDraft((now) => ({ ...now, icon })))
      }
      pendingName={pendingName}
      canContinue={canContinueFromDetails(draft)}
      onContinue={nav.next}
      onBack={nav.back}
    />
  );
}
