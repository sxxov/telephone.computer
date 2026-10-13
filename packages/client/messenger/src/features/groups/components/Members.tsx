import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Action, Field, Status } from "../../account/components/Form";
import {
  useInvite,
  useLeaveGroup,
  useRevokeInvite,
  type ReadyAccount,
} from "../api";
import { chooseGroupView, useGroupView } from "../hooks/useGroupView";
import type { GroupItem } from "../requests";
import { errorText } from "../text";
import { MemberList } from "./MemberList";

type Role = "admin" | "member";

function RoleChoice(props: r<{ role: Role; onChange: (role: Role) => void }>) {
  return (
    <View style={styles.roles}>
      {(["member", "admin"] as const).map((role: Role) => (
        <Pressable
          key={role}
          accessibilityRole="radio"
          accessibilityState={{ selected: props.role === role }}
          onPress={() => props.onChange(role)}
          style={[styles.role, props.role === role && styles.chosen]}
        >
          <Text>{role === "admin" ? "Admin" : "Member"}</Text>
        </Pressable>
      ))}
    </View>
  );
}

/** Invites by email; the invited person joins with the code shown here. */
function Invite(props: r<{ account: ReadyAccount; group: GroupItem }>) {
  const invite = useInvite(props.account, props.group.groupId);
  const revoke = useRevokeInvite(props.account, props.group.groupId);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Role>("member");
  const sent = invite.data?.kind === "invited" ? invite.data : null;
  return (
    <>
      <Field
        label="Email to invite"
        kind="email"
        value={email}
        onChange={setEmail}
      />
      {props.group.role === "owner" && (
        <RoleChoice role={role} onChange={setRole} />
      )}
      <Action
        label="Invite"
        disabled={invite.isPending || email.trim() === ""}
        onPress={() => invite.mutate({ email: email.trim(), role })}
      />
      {sent !== null && (
        <>
          <Text style={styles.detail}>
            Send this code to the person you invited. They enter it under
            Account to join.
          </Text>
          <Text selectable style={styles.code}>
            {sent.token}
          </Text>
          <Action
            quiet
            label={
              revoke.data === undefined
                ? "Revoke this invitation"
                : "Invitation revoked"
            }
            disabled={revoke.isPending || revoke.data !== undefined}
            onPress={() => revoke.mutate(sent.invitationId)}
          />
        </>
      )}
      <Status
        text={
          invite.isError
            ? errorText(invite.error)
            : invite.data?.kind === "not_authorized"
              ? "You cannot invite people to this group."
              : ""
        }
      />
    </>
  );
}

const roleText = { owner: "owner", admin: "admin", member: "member" } as const;

/** Members, roles (owner, admin, member) and invitations of one paid group. */
export function Members(props: r<{ account: ReadyAccount; group: GroupItem }>) {
  const router = useRouter();
  const view = useGroupView();
  const leave = useLeaveGroup(props.account, props.group.groupId);
  const { group } = props;
  const showing = view.kind === "paid" && view.groupId === group.groupId;
  const canInvite =
    group.role !== "member" &&
    (group.status === "active" || group.status === "provisioning");
  return (
    <>
      <Text style={styles.section}>Members</Text>
      <Text style={styles.detail}>
        You are this group's {roleText[group.role]}.
      </Text>
      <MemberList account={props.account} group={group} />
      {canInvite && <Invite account={props.account} group={group} />}
      {group.role !== "owner" && (
        <Action
          quiet
          label="Leave this group"
          disabled={leave.isPending}
          onPress={() =>
            leave.mutate(undefined, {
              onSuccess: (kind: string) => {
                if (kind === "not_authorized") return;
                if (showing) chooseGroupView({ kind: "all" });
                router.back();
              },
            })
          }
        />
      )}
      <Status
        text={
          leave.isError
            ? errorText(leave.error)
            : leave.data === "not_authorized"
              ? "You cannot leave this group."
              : ""
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 20, fontSize: 17, fontWeight: "600", color: "#101820" },
  detail: { marginTop: 8, color: "#35454f", fontSize: 15 },
  code: { marginTop: 8, fontSize: 16, fontWeight: "600", color: "#101820" },
  roles: { flexDirection: "row", gap: 8, marginTop: 12 },
  role: {
    padding: 10,
    borderWidth: 1,
    borderColor: "#70818b",
    borderRadius: 8,
  },
  chosen: { backgroundColor: "#dfe8ee" },
});
