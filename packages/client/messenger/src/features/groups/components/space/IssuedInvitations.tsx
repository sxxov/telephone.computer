import { Share } from "react-native";
import { useEffect } from "react";
import {
  setIssuedInvitations,
  useIssuedInvitations,
} from "../../hooks/useGroupDraft";
import type { IssuedInvitation } from "../../space-creation";
import { IssuedInvitationsView } from "./IssuedInvitationsView";

/**
 * The invitations issued when the Space was made. They are kept in memory
 * until this screen closes: the server shows a code only once.
 */
export function IssuedInvitations() {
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
        void Share.share({ message: invitation.token })
      }
    />
  );
}
