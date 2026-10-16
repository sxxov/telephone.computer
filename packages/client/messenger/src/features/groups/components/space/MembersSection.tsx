import {
  useMembers,
  useRemoveMember,
  useSetMemberRole,
  type ReadyAccount,
} from "../../api";
import { memberRow, type Member, type MemberRow } from "../../members";
import type { GroupItem } from "../../requests";
import { errorText, memberChangeText } from "../../text";
import { MembersView } from "./MembersView";

/** The Space's members and what the viewer may do with each. */
export function MembersSection(
  props: r<{ account: ReadyAccount; group: GroupItem }>,
) {
  const { account, group } = props;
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
      busy={remove.isPending || role.isPending}
      onRole={(member: r<MemberRow>) => {
        if (member.makeRole !== null)
          role.mutate({
            memberTenantId: member.memberTenantId,
            role: member.makeRole,
          });
      }}
      onRemove={(member: r<MemberRow>) => remove.mutate(member.memberTenantId)}
      status={
        failure !== null
          ? errorText(failure)
          : answer === undefined
            ? ""
            : memberChangeText(answer)
      }
    />
  );
}
