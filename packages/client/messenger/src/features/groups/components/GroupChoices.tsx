import { useRouter } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ALL_CHATS_ID, type LocalChatFilter } from "../../../data/groups";
import type { PaidAccount, usePaidGroups } from "../api";
import { chooseGroupView } from "../hooks/useGroupView";
import type { GroupItem } from "../requests";
import { accountText } from "../text";
import type { GroupView } from "../view";

function Choice(
  props: r<{
    label: string;
    detail: string;
    selected: boolean;
    disabled: boolean;
    onPress: () => void;
    onEdit: (() => void) | null;
  }>,
) {
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.label}
        accessibilityState={{
          selected: props.selected,
          disabled: props.disabled,
        }}
        disabled={props.disabled}
        onPress={props.onPress}
        style={styles.choice}
      >
        <Text style={styles.name}>
          {props.label}
          {props.detail === "" ? "" : ` · ${props.detail}`}
        </Text>
      </Pressable>
      {props.onEdit !== null && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Edit ${props.label}`}
          onPress={props.onEdit}
          style={styles.edit}
        >
          <Text style={styles.editText}>Edit</Text>
        </Pressable>
      )}
    </View>
  );
}

/** Paid groups can be chosen while active or provisioning. */
function usable(group: r<GroupItem>): boolean {
  return group.status === "active" || group.status === "provisioning";
}

export function PaidChoices(
  props: r<{
    paid: PaidAccount;
    groups: ReturnType<typeof usePaidGroups>;
    view: GroupView;
    onChosen: () => void;
  }>,
) {
  const router = useRouter();
  const { groups } = props;
  let status = "";
  if (props.paid.kind !== "ready") status = accountText(props.paid.kind);
  else if (groups.failed) status = "Could not load paid groups.";
  else if (groups.pending) status = "Loading paid groups…";
  else if (groups.items.length === 0)
    status = "No paid groups yet. Create one under Account.";
  return (
    <>
      <Text style={styles.section}>Paid groups</Text>
      {status !== "" && <Text style={styles.detail}>{status}</Text>}
      {groups.items.map((group: r<GroupItem>) => (
        <Choice
          key={`paid:${group.groupId}`}
          label={group.name}
          detail={group.status === "active" ? "" : group.status}
          selected={
            props.view.kind === "paid" && props.view.groupId === group.groupId
          }
          disabled={!usable(group)}
          onPress={() => {
            chooseGroupView({ kind: "paid", groupId: group.groupId });
            props.onChosen();
          }}
          onEdit={() =>
            router.push({
              pathname: "/groups/[id]",
              params: { id: group.groupId },
            })
          }
        />
      ))}
    </>
  );
}

function localView(filter: r<LocalChatFilter>): GroupView {
  return filter.kind === "all"
    ? { kind: "all" }
    : { kind: "local", filterId: filter.id };
}

export function LocalChoices(
  props: r<{
    filters: LocalChatFilter[] | null;
    failed: boolean;
    view: GroupView;
    onChosen: () => void;
  }>,
) {
  const router = useRouter();
  const filters = props.filters ?? [
    { id: ALL_CHATS_ID, name: "All Chats", kind: "all" as const },
  ];
  return (
    <>
      <Text style={styles.section}>Local filters</Text>
      <Text style={styles.detail}>
        {props.failed
          ? "Local filters are unavailable."
          : "Filters stay on this phone when you sign in or out."}
      </Text>
      {filters.map((filter: r<LocalChatFilter>) => (
        <Choice
          key={filter.id}
          label={filter.name}
          detail=""
          selected={
            filter.kind === "all"
              ? props.view.kind === "all"
              : props.view.kind === "local" && props.view.filterId === filter.id
          }
          disabled={false}
          onPress={() => {
            chooseGroupView(localView(filter));
            props.onChosen();
          }}
          onEdit={
            filter.kind === "all"
              ? null
              : () =>
                  router.push({
                    pathname: "/groups/[id]",
                    params: { id: filter.id, kind: "local" },
                  })
          }
        />
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: 12, fontSize: 17, fontWeight: "600", color: "#101820" },
  detail: { marginTop: 6, color: "#35454f", fontSize: 15 },
  row: { flexDirection: "row", alignItems: "center", marginTop: 6 },
  choice: {
    flex: 1,
    minHeight: 44,
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  name: { fontSize: 16, color: "#101820" },
  edit: { minHeight: 44, justifyContent: "center", paddingHorizontal: 10 },
  editText: { color: "#204d75", fontSize: 15 },
});
