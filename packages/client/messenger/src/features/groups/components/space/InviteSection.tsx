import { useRouter } from "expo-router";
import { changePlanHref } from "../../../billing/plans-route";
import { useInvite, useRevokeInvite, type ReadyAccount } from "../../api";
import type { GroupItem } from "../../requests";
import { errorText, inviteAnswerText } from "../../text";
import { useConfirm } from "../../../../ui/form/ConfirmHost";
import { nativeActions } from "../../../../ui/form/native-actions";
import { shareInvite } from "./share";
import { inviteByEmailPrompt, revokeInvitationQuestion } from "./confirmations";
import { canInvite } from "./InviteLinkSection";
import { InviteForm } from "./InviteForm";

/** Invite by email for the Space's owner or an admin; nothing for a member. */
export function InviteSection(
  props: r<{ account: ReadyAccount; group: GroupItem }>,
) {
  const { group } = props;
  const router = useRouter();
  const ask = useConfirm();
  const invite = useInvite(props.account, group.groupId);
  const revoke = useRevokeInvite(props.account, group.groupId);
  if (!canInvite(group)) return null;
  const sent = invite.data?.kind === "invited" ? invite.data : null;
  return (
    <InviteForm
      busy={invite.isPending}
      onAsk={() =>
        ask(
          inviteByEmailPrompt(
            group.role === "owner",
            (email: string, role: "admin" | "member") =>
              invite.mutate({ email, role }),
          ),
        )
      }
      issued={
        sent === null
          ? null
          : {
              revoked: revoke.data !== undefined,
              revoking: revoke.isPending,
            }
      }
      onShare={() => {
        if (sent !== null) shareInvite(nativeActions, group.name, sent.token);
      }}
      onRevoke={() => {
        if (sent !== null)
          ask(revokeInvitationQuestion(() => revoke.mutate(sent.invitationId)));
      }}
      status={
        invite.isError
          ? errorText(invite.error)
          : inviteAnswerText(invite.data?.kind)
      }
      // A plan with no seat left: its owner can upgrade it (C134).
      onUpgrade={
        group.role === "owner" && invite.data?.kind === "seat_limit"
          ? () => router.push(changePlanHref(group.groupId))
          : null
      }
    />
  );
}
