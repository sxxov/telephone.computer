import { useState } from "react";
import { Share } from "react-native";
import { useInvite, useRevokeInvite, type ReadyAccount } from "../../api";
import type { GroupItem } from "../../requests";
import { errorText } from "../../text";
import { InviteForm, type InviteRole } from "./InviteForm";

/** Invite by email for the Space's owner or an admin; nothing for a member. */
export function InviteSection(
  props: r<{ account: ReadyAccount; group: GroupItem }>,
) {
  const { group } = props;
  const invite = useInvite(props.account, group.groupId);
  const revoke = useRevokeInvite(props.account, group.groupId);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<InviteRole>("member");
  const allowed =
    group.role !== "member" &&
    (group.status === "active" || group.status === "provisioning");
  if (!allowed) return null;
  const sent = invite.data?.kind === "invited" ? invite.data : null;
  return (
    <InviteForm
      email={email}
      onEmail={setEmail}
      role={group.role === "owner" ? role : null}
      onRole={setRole}
      busy={invite.isPending}
      onInvite={() => invite.mutate({ email: email.trim(), role })}
      issued={
        sent === null
          ? null
          : {
              revoked: revoke.data !== undefined,
              revoking: revoke.isPending,
            }
      }
      onShare={() => {
        if (sent !== null) void Share.share({ message: sent.token });
      }}
      onRevoke={() => {
        if (sent !== null) revoke.mutate(sent.invitationId);
      }}
      status={
        invite.isError
          ? errorText(invite.error)
          : invite.data?.kind === "not_authorized"
            ? "You cannot invite people to this Space."
            : ""
      }
    />
  );
}
