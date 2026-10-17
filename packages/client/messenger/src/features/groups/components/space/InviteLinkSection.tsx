import { useRouter } from "expo-router";
import { useEffect } from "react";
import { changePlanHref } from "../../../billing/plans-route";
import { type ReadyAccount } from "../../api";
import { setIssuedLink, useIssuedLink } from "../../hooks/useGroupDraft";
import {
  useCreateInviteLink,
  useInviteLinks,
  useRevokeInviteLink,
} from "../../hooks/useInviteLinks";
import { linkAnswerText, linkRows } from "../../invite-links";
import type { GroupItem } from "../../requests";
import { errorText } from "../../text";
import { useConfirm } from "../../../../ui/form/ConfirmHost";
import { nativeActions } from "../../../../ui/form/native-actions";
import { shareInvite } from "./share";
import { revokeLinkQuestion } from "./confirmations";
import { InviteLinkView } from "./InviteLinkView";

/** Whether the Space can still admit people: it is not paused, expired or gone. */
export function canInvite(group: r<GroupItem>): boolean {
  return (
    group.role !== "member" &&
    (group.status === "active" || group.status === "provisioning")
  );
}

/**
 * The Space's invite links for the owner or an admin (nothing for a member).
 * The link made with the Space, or one made here, can be shared until this
 * screen closes; the server never shows a token again. Revoking a link asks
 * first.
 */
export function InviteLinkSection(
  props: r<{ account: ReadyAccount; group: GroupItem }>,
) {
  const { account, group } = props;
  const router = useRouter();
  const allowed = canInvite(group);
  const ask = useConfirm();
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
        if (fresh !== null) shareInvite(nativeActions, group.name, fresh.token);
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
        ask(
          revokeLinkQuestion(() =>
            revoke.mutate(linkId, {
              // A revoked link has nothing left to share.
              onSuccess: () => {
                if (fresh?.linkId === linkId) setIssuedLink(null);
              },
            }),
          ),
        )
      }
      status={failure !== null ? errorText(failure) : linkAnswerText(answer)}
      // A plan with no seat left: its owner can upgrade it (C134).
      onUpgrade={
        group.role === "owner" && answer === "seat_limit"
          ? () => router.push(changePlanHref(group.groupId))
          : null
      }
    />
  );
}
