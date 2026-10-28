import { useRouter } from "expo-router";
import { useState } from "react";
import { changePlanHref } from "../../billing/plans-route";
import type { ReadyAccount } from "../api";
import type { InviteAddress } from "../components/invite/InviteSections";
import {
  askFirst,
  revokeLinkQuestion,
} from "../components/space/confirmations";
import { shareInviteNow } from "../components/space/system";
import { addEmail } from "../draft";
import type { SpaceInvitation } from "../invitations";
import { linkAnswerText, linkRows } from "../invite-links";
import type { GroupItem } from "../requests";
import { EMAIL_ERRORS, errorText, inviteAnswerText } from "../text";
import {
  useRevokeInvitation,
  useSendInvites,
  useSpaceInvitations,
} from "./useInvitations";
import {
  useCreateInviteLink,
  useInviteLinks,
  useRevokeInviteLink,
} from "./useInviteLinks";
import { setIssuedLink, useIssuedLink } from "./useGroupDraft";

/** Whether the Space can still admit people and the viewer may invite them: its owner or an admin, while paid. */
export function canInvite(group: r<GroupItem>): boolean {
  return (
    group.role !== "member" &&
    (group.status === "active" || group.status === "provisioning")
  );
}

/** The link this phone made for the Space, shared again; or a new one made first, then shared. */
function useShareLink(account: ReadyAccount, group: r<GroupItem>) {
  const create = useCreateInviteLink(account, group.groupId);
  const issued = useIssuedLink();
  const share = () => {
    if (issued?.groupId === group.groupId) {
      shareInviteNow(group.name, issued.token);
      return;
    }
    create.mutate(undefined, {
      onSuccess: (made) => {
        if (made.kind !== "created") return;
        setIssuedLink({ ...made, groupId: group.groupId });
        shareInviteNow(group.name, made.token);
      },
    });
  };
  return { share, create };
}

/**
 * Everything the Space's invite page shows and does (C137): its unanswered invites as the removable list, an
 * address added and invited at once, the invite link shared through the system share sheet (made first when this
 * phone holds none), and the active links, each revocable after a confirmation.
 */
export function useSpaceInvitePage(account: ReadyAccount, group: r<GroupItem>) {
  const router = useRouter();
  const allowed = canInvite(group);
  const invitations = useSpaceInvitations(account, group.groupId, allowed);
  const send = useSendInvites(account, group.groupId);
  const revoke = useRevokeInvitation(account, group.groupId);
  const links = useInviteLinks(account, group.groupId, allowed);
  const revokeLink = useRevokeInviteLink(account, group.groupId);
  const link = useShareLink(account, group);
  const [emailError, setEmailError] = useState<string | undefined>(undefined);
  const emails = invitations.items.map(
    (item: r<SpaceInvitation>) => item.email,
  );
  const refusal = send.data?.kind ?? link.create.data?.kind;
  const failure = send.error ?? revoke.error ?? link.create.error ?? null;
  return {
    allowed,
    addresses: invitations.items.map(
      (item: r<SpaceInvitation>): InviteAddress => ({
        key: item.invitationId,
        email: item.email,
        removing: revoke.isPending && revoke.variables === item.invitationId,
      }),
    ),
    onAdd: (typed: string): boolean => {
      const entry = addEmail(emails, typed);
      setEmailError(
        entry.kind === "added" ? undefined : EMAIL_ERRORS[entry.kind],
      );
      if (entry.kind !== "added") return false;
      send.mutate(entry.emails.slice(-1));
      return true;
    },
    onRemove: (address: r<InviteAddress>) => revoke.mutate(address.key),
    emailError,
    adding: send.isPending,
    onShareLink: link.share,
    linkBusy: link.create.isPending,
    status:
      failure !== null
        ? errorText(failure)
        : inviteAnswerText(send.data?.kind) ||
          linkAnswerText(link.create.data?.kind),
    // A plan with no seat left: its owner can upgrade it (C134).
    onUpgrade:
      group.role === "owner" && refusal === "seat_limit"
        ? () => router.push(changePlanHref(group.groupId))
        : null,
    links: {
      read: {
        items: linkRows(links.items),
        state: links.state,
        failed: links.failed,
        hasMore: links.hasMore,
        loadingMore: links.loadingMore,
        loadMore: links.loadMore,
        retry: links.retry,
      },
      remember: `invite.links.${group.groupId}`,
      busy: revokeLink.isPending,
      onRevoke: (linkId: string) =>
        askFirst(revokeLinkQuestion(() => revokeLink.mutate(linkId))),
    },
  };
}
