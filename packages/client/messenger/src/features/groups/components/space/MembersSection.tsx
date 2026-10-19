import {
  useMembers,
  useRemoveMember,
  useSetMemberRole,
  type ReadyAccount,
} from "../../api";
import { canInvite } from "../../hooks/useSpaceInvitePage";
import { spaceInviteHref } from "../../steps";
import { memberRow, type Member, type MemberRow } from "../../members";
import type { GroupItem } from "../../requests";
import { errorText, memberChangeText } from "../../text";
import { useRouter } from "expo-router";
import { useTheme } from "../../../../ui/theme/useTheme";
import { presentActions } from "../../../../ui/form/actions";
import { useConfirm } from "../../../../ui/form/ConfirmHost";
import { nativeActions } from "../../../../ui/form/native-actions";
import { removeMemberQuestion } from "./confirmations";
import { memberActions } from "./member-actions";
import { MembersView } from "./MembersView";

/**
 * The Space's members and what the viewer may do with each. Every change
 * asks first: removing a member, and giving or taking away the admin role.
 */
export function MembersSection(
  props: r<{ account: ReadyAccount; group: GroupItem }>,
) {
  const { account, group } = props;
  const router = useRouter();
  const platform = useTheme().platform;
  const ask = useConfirm();
  const members = useMembers(account, group.groupId);
  const remove = useRemoveMember(account, group.groupId);
  const role = useSetMemberRole(account, group.groupId);
  const { read } = members;
  const failure = remove.isError ? remove.error : role.error;
  const answer = role.data ?? remove.data;
  const viewer = {
    role: group.role,
    expired: group.status === "expired",
    selfId: account.userId,
  };
  const removeMember = (member: r<MemberRow>) =>
    remove.mutate(member.memberTenantId);
  return (
    <MembersView
      state={
        members.failed ? "failed" : read.kind === "ready" ? "ready" : "loading"
      }
      onRetry={members.retry}
      rows={
        read.kind === "ready"
          ? read.members.map((member: r<Member>) => memberRow(member, viewer))
          : []
      }
      more={
        read.kind === "ready" && members.hasMore
          ? { loading: members.loadingMore, onLoad: members.loadMore }
          : null
      }
      onMember={(member: r<MemberRow>) =>
        presentActions(
          nativeActions,
          platform,
          member.name,
          memberActions(member, {
            ask,
            setRole: (target, next) =>
              role.mutate({
                memberTenantId: target.memberTenantId,
                role: next,
              }),
            remove: removeMember,
          }),
        )
      }
      onRemove={(member: r<MemberRow>) =>
        ask(removeMemberQuestion(member.name, () => removeMember(member)))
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
