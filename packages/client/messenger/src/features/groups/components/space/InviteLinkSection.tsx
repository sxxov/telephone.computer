import { useEffect } from "react";
import { Share } from "react-native";
import { type ReadyAccount } from "../../api";
import { setIssuedLink, useIssuedLink } from "../../hooks/useGroupDraft";
import {
  useCreateInviteLink,
  useInviteLinks,
  useRevokeInviteLink,
} from "../../hooks/useInviteLinks";
import { inviteMessage } from "../../invite-link";
import { linkAnswerText, linkRows } from "../../invite-links";
import type { GroupItem } from "../../requests";
import { errorText } from "../../text";
import { InviteLinkView } from "./InviteLinkView";

/** Whether the Space can still admit people: it is not paused, expired or gone. */
function canInvite(group: r<GroupItem>): boolean {
  return (
    group.role !== "member" &&
    (group.status === "active" || group.status === "provisioning")
  );
}

/**
 * The Space's invite links for the owner or an admin (nothing for a member).
 * The link made with the Space, or one made here, can be shared until this
 * screen closes; the server never shows a token again.
 */
export function InviteLinkSection(
  props: r<{ account: ReadyAccount; group: GroupItem }>,
) {
  const { account, group } = props;
  const allowed = canInvite(group);
  const links = useInviteLinks(account, group.groupId, allowed);
  const create = useCreateInviteLink(account, group.groupId);
  const revoke = useRevokeInviteLink(account, group.groupId);
  const issued = useIssuedLink();
  const fresh = issued?.groupId === group.groupId ? issued : null;
  useEffect(
    () => () => {
      setIssuedLink(null);
    },
    [],
  );
  if (!allowed) return null;
  const failure = create.isError
    ? create.error
    : revoke.isError
      ? revoke.error
      : null;
  const answer = revoke.data ?? create.data?.kind;
  return (
    <InviteLinkView
      state={links.failed ? "failed" : links.pending ? "loading" : "ready"}
      onRetry={links.retry}
      shareable={fresh !== null}
      onShare={() => {
        if (fresh !== null)
          void Share.share({ message: inviteMessage(group.name, fresh.token) });
      }}
      rows={linkRows(links.items)}
      more={
        links.hasMore
          ? { loading: links.loadingMore, onLoad: links.loadMore }
          : null
      }
      busy={create.isPending || revoke.isPending}
      onCreate={() =>
        create.mutate(undefined, {
          onSuccess: (made) => {
            if (made.kind === "created")
              setIssuedLink({
                groupId: group.groupId,
                linkId: made.linkId,
                token: made.token,
                expiresAt: made.expiresAt,
                maxUses: made.maxUses,
              });
          },
        })
      }
      onRevoke={(linkId: string) =>
        revoke.mutate(linkId, {
          // A revoked link has nothing left to share.
          onSuccess: () => {
            if (fresh?.linkId === linkId) setIssuedLink(null);
          },
        })
      }
      status={failure !== null ? errorText(failure) : linkAnswerText(answer)}
    />
  );
}
