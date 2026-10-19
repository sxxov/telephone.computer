import * as Crypto from "expo-crypto";
import { useState } from "react";
import { nativeActions } from "../../../ui/form/native-actions";
import { InviteView } from "../components/flow/InviteView";
import type { InviteAddress } from "../components/invite/InviteSections";
import { addEmail } from "../draft";
import { useFlowNavigation } from "../hooks/useFlowNavigation";
import { updateDraft, useGroupDraft } from "../hooks/useGroupDraft";
import { shareInvite } from "../components/space/share";
import { newInviteToken } from "../invite-link";
import { EMAIL_ERRORS } from "../text";

/**
 * Step 3 of the new Space flow: who to invite (C137). The addresses wait in the draft and go out when the Space is
 * made. The invite link opens the share sheet now: its token is made on the phone the first time, kept in the draft,
 * and the Space's link is made with it.
 */
export function InviteMembersScreen() {
  const nav = useFlowNavigation("invite");
  const draft = useGroupDraft();
  const [emailError, setEmailError] = useState<string | undefined>(undefined);
  const add = (typed: string): boolean => {
    const entry = addEmail(draft.emails, typed);
    if (entry.kind !== "added") {
      setEmailError(EMAIL_ERRORS[entry.kind]);
      return false;
    }
    updateDraft((now) => ({ ...now, emails: entry.emails }));
    setEmailError(undefined);
    return true;
  };
  const shareLink = () => {
    const token = draft.linkToken ?? newInviteToken(Crypto.getRandomBytes);
    if (draft.linkToken === null)
      updateDraft((now) => ({ ...now, linkToken: token }));
    const name = draft.name.trim();
    shareInvite(nativeActions, name === "" ? "my Space" : name, token);
  };
  return (
    <InviteView
      addresses={draft.emails.map((email: string): InviteAddress => ({
        key: email,
        email,
        removing: false,
      }))}
      onAdd={add}
      onRemove={(address: r<InviteAddress>) =>
        updateDraft((now) => ({
          ...now,
          emails: now.emails.filter((kept: string) => kept !== address.email),
        }))
      }
      emailError={emailError}
      onShareLink={shareLink}
      onSkip={nav.next}
      onContinue={nav.next}
    />
  );
}
