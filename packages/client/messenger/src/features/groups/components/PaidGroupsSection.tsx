import type { JoinGroupResult } from "@common/contracts/http/groups";
import { useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, TextInput } from "react-native";
import { Action, Field, Status } from "../../account/components/Form";
import {
  useCreateGroup,
  useJoinGroup,
  usePaidGroups,
  usePendingCreation,
  type ReadyAccount,
} from "../api";
import type { CreationOutcome } from "../creation";
import type { GroupItem } from "../requests";
import { creationText, errorText } from "../text";

/**
 * Creates a new paid group (C46: never a converted filter). An unconfirmed
 * creation is kept on this phone and retried with the same operation id.
 */
function CreateGroup(props: r<{ account: ReadyAccount }>) {
  const router = useRouter();
  const pending = usePendingCreation(props.account);
  const create = useCreateGroup(props.account);
  const [name, setName] = useState("");
  const intent = pending.data ?? null;
  const submit = () =>
    create.mutate(intent?.name ?? name, {
      onSuccess: (outcome: r<CreationOutcome>) => {
        if (outcome.kind !== "created") return;
        setName("");
        router.push({
          pathname: "/groups/[id]",
          params: { id: outcome.groupId },
        });
      },
    });
  return (
    <>
      {intent === null ? (
        <Field label="New paid group name" value={name} onChange={setName} />
      ) : (
        <Text style={styles.detail}>
          Creating “{intent.name}” was not confirmed. Trying again sends the
          same request, so only one group is made.
        </Text>
      )}
      <Action
        label={intent === null ? "Create paid group" : "Try creating it again"}
        disabled={
          create.isPending ||
          pending.isPending ||
          (intent === null && name.trim() === "")
        }
        onPress={submit}
      />
      <Status
        text={
          create.isError
            ? errorText(create.error)
            : create.data === undefined
              ? ""
              : creationText(create.data)
        }
      />
    </>
  );
}

function joinText(kind: JoinGroupResult["kind"] | undefined): string {
  switch (kind) {
    case undefined:
      return "";
    case "joined":
    case "existing":
      return "You are in the group. Choose it from the groups on Chats.";
    case "invalid_invitation":
      return "This code is not for your account, or it has expired.";
    case "capacity_exhausted":
      return "The group service is busy. Try again shortly.";
  }
}

function JoinGroup(props: r<{ account: ReadyAccount }>) {
  const join = useJoinGroup(props.account);
  const [code, setCode] = useState("");
  return (
    <>
      <TextInput
        accessibilityLabel="Invitation code"
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={setCode}
        placeholder="Invitation code"
        style={styles.input}
        value={code}
      />
      <Action
        label="Join paid group"
        disabled={join.isPending || code.trim() === ""}
        onPress={() =>
          join.mutate(code.trim(), { onSuccess: () => setCode("") })
        }
      />
      <Status
        text={join.isError ? errorText(join.error) : joinText(join.data)}
      />
    </>
  );
}

/** The account's paid groups: create, join and open one. */
export function PaidGroupsSection(props: r<{ account: ReadyAccount }>) {
  const router = useRouter();
  const groups = usePaidGroups({ kind: "ready", account: props.account });
  return (
    <>
      <Text style={styles.section}>Paid groups</Text>
      <CreateGroup account={props.account} />
      <JoinGroup account={props.account} />
      <Status
        text={
          groups.failed
            ? "Could not load paid groups."
            : groups.pending
              ? "Loading paid groups…"
              : ""
        }
      />
      {groups.items.map((group: r<GroupItem>) => (
        <Action
          key={group.groupId}
          quiet
          label={`${group.name} · ${group.status} · ${group.role}`}
          onPress={() =>
            router.push({
              pathname: "/groups/[id]",
              params: { id: group.groupId },
            })
          }
        />
      ))}
      {groups.hasMore && (
        <Action
          quiet
          label="More paid groups"
          disabled={groups.loadingMore}
          onPress={groups.loadMore}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 24, fontSize: 20, fontWeight: "600", color: "#101820" },
  detail: { marginTop: 12, color: "#35454f", fontSize: 16 },
  input: {
    marginTop: 12,
    borderWidth: 1,
    borderColor: "#70818b",
    padding: 12,
    fontSize: 16,
  },
});
