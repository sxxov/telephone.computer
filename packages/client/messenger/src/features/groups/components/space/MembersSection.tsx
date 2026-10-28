import { useRouter } from "expo-router";
import {
  useMembers,
  useRemoveMember,
  useSetMemberRole,
  type ReadyAccount,
} from "../../api";
import { canInvite } from "../../hooks/useSpaceInvitePage";
import { memberRow, type Member, type MemberRow } from "../../members";
import type { GroupItem } from "../../requests";
import { spaceInviteHref } from "../../steps";
import { errorText, memberChangeText } from "../../text";
import { askFirst, removeMemberQuestion } from "./confirmations";
import { chooseMemberAction } from "./member-actions";
import { MembersView, type MembersViewProps } from "./MembersView";

/** The members' read as the section reads it: their rows, and what the read is doing. */
function membersRead(
  members: r<ReturnType<typeof useMembers>>,
  rows: readonly MemberRow[],
): MembersViewProps["read"] {
  const ready = members.read.kind === "ready";
  return {
    items: rows,
    state: ready
      ? rows.length === 0
        ? "empty"
        : "ready"
      : members.failed
        ? "failed"
        : "pending",
    failed: members.failed,
    hasMore: ready && members.hasMore,
    loadingMore: members.loadingMore,
    loadMore: members.loadMore,
    retry: members.retry,
  };
}

/**
 * The Space's members and what the viewer may do with each. Every change
 * asks first: removing a member, and giving or taking away the admin role.
 */
export function MembersSection(
  props: r<{ account: ReadyAccount; group: GroupItem }>,
) {
  const { account, group } = props;
  const router = useRouter();
  const members = useMembers(account, group.groupId);
  const remove = useRemoveMember(account, group.groupId);
  const role = useSetMemberRole(account, group.groupId);
  const failure = remove.isError ? remove.error : role.error;
  const answer = role.data ?? remove.data;
  const viewer = {
    role: group.role,
    expired: group.status === "expired",
    selfId: account.userId,
  };
  const rows =
    members.read.kind === "ready"
      ? members.read.members.map((member: r<Member>) =>
          memberRow(member, viewer),
        )
      : [];
  return (
    <MembersView
      read={membersRead(members, rows)}
      remember={`space.members.${group.groupId}`}
      onMember={(member: r<MemberRow>) =>
        chooseMemberAction(member, {
          ask: askFirst,
          setRole: (target, next) =>
            role.mutate({ memberTenantId: target.memberTenantId, role: next }),
          remove: (target) => remove.mutate(target.memberTenantId),
        })
      }
      onRemove={(member: r<MemberRow>) =>
        askFirst(
          removeMemberQuestion(member.name, () =>
            remove.mutate(member.memberTenantId),
          ),
        )
      }
      status={
        failure !== null
          ? errorText(failure)
          : answer === undefined
            ? ""
            : memberChangeText(answer)
      }
      onInvite={
        canInvite(group)
          ? () => router.push(spaceInviteHref(group.groupId))
          : null
      }
    />
  );
}
