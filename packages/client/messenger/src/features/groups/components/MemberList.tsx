import { StyleSheet, Text, View } from "react-native";
import { Action, Status } from "../../account/components/Form";
import {
  useMembers,
  useRemoveMember,
  useSetMemberRole,
  type ReadyAccount,
} from "../api";
import {
  canRemove,
  otherRole,
  type Member,
  type MembersRead,
} from "../members";
import type { GroupItem } from "../requests";
import { errorText, memberChangeText } from "../text";

type RoleChange = { memberTenantId: string; role: "admin" | "member" };

const roleText = { owner: "Owner", admin: "Admin", member: "Member" } as const;
const statusText = {
  ready: "",
  provisioning: " · getting ready",
  failed: " · could not get ready",
} as const;

function readText(read: r<MembersRead>, failed: boolean): string {
  if (failed) return "Could not read this group's members.";
  switch (read.kind) {
    case "loading":
    case "changed":
      return "Reading members…";
    case "not_authorized":
      return "You no longer have access to this group.";
    case "ready":
      return "";
  }
}

function MemberRow(
  props: r<{
    member: Member;
    group: GroupItem;
    selfId: string;
    busy: boolean;
    onRemove: (memberTenantId: string) => void;
    onRole: (change: r<RoleChange>) => void;
  }>,
) {
  const { member, group } = props;
  const open = group.status !== "expired";
  const role = open ? otherRole(group.role, member) : null;
  const self = member.memberTenantId === props.selfId;
  return (
    <View style={styles.row}>
      <Text style={styles.name}>
        {self ? "You" : (member.name ?? "Unnamed member")}
      </Text>
      <Text style={styles.detail}>
        {roleText[member.role]}
        {statusText[member.status]}
      </Text>
      {role !== null && (
        <Action
          quiet
          label={role === "admin" ? "Make admin" : "Make member"}
          disabled={props.busy}
          onPress={() =>
            props.onRole({ memberTenantId: member.memberTenantId, role })
          }
        />
      )}
      {open && canRemove(group.role, member, props.selfId) && (
        <Action
          quiet
          label="Remove from group"
          disabled={props.busy}
          onPress={() => props.onRemove(member.memberTenantId)}
        />
      )}
    </View>
  );
}

/** A paid group's members, newest first, with the actions the role allows. */
export function MemberList(
  props: r<{ account: ReadyAccount; group: GroupItem }>,
) {
  const { groupId } = props.group;
  const members = useMembers(props.account, groupId);
  const remove = useRemoveMember(props.account, groupId);
  const role = useSetMemberRole(props.account, groupId);
  const busy = remove.isPending || role.isPending;
  const { read } = members;
  const failure = remove.isError ? remove.error : role.error;
  const answer = role.data ?? remove.data;
  return (
    <>
      <Text style={styles.detail}>{readText(read, members.failed)}</Text>
      {read.kind === "ready" &&
        read.members.map((member: r<Member>) => (
          <MemberRow
            key={member.memberTenantId}
            member={member}
            group={props.group}
            selfId={props.account.userId}
            busy={busy}
            onRemove={(memberTenantId: string) => remove.mutate(memberTenantId)}
            onRole={(change: r<RoleChange>) => role.mutate(change)}
          />
        ))}
      {members.failed && <Action label="Try again" onPress={members.retry} />}
      {read.kind === "ready" && members.hasMore && (
        <Action
          quiet
          label={members.loadingMore ? "Reading members…" : "Show more members"}
          disabled={members.loadingMore}
          onPress={members.loadMore}
        />
      )}
      <Status
        text={
          failure !== null
            ? errorText(failure)
            : answer === undefined
              ? ""
              : memberChangeText(answer)
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    marginTop: 12,
    paddingBottom: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "#c9d3d9",
  },
  name: { fontSize: 16, fontWeight: "600", color: "#101820" },
  detail: { marginTop: 4, color: "#35454f", fontSize: 15 },
});
