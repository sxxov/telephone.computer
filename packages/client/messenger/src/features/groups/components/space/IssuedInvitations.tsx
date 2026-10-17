import { useEffect } from "react";
import {
  setIssuedInvitations,
  useIssuedInvitations,
} from "../../hooks/useGroupDraft";
import type { IssuedInvitation } from "../../space-creation";
import { nativeActions } from "../../../../ui/form/native-actions";
import { shareInvite } from "./share";
import { IssuedInvitationsView } from "./IssuedInvitationsView";

/**
 * The invitations issued when the Space was made. They are kept in memory
 * until this screen closes: the server shows a code only once. A code is sent
 * as the same message as an invite link's.
 */
export function IssuedInvitations(props: r<{ spaceName: string }>) {
  const invitations = useIssuedInvitations();
  useEffect(
    () => () => {
      setIssuedInvitations([]);
    },
    [],
  );
  return (
    <IssuedInvitationsView
      invitations={invitations}
      onShare={(invitation: r<IssuedInvitation>) =>
        shareInvite(nativeActions, props.spaceName, invitation.token)
      }
    />
  );
}
