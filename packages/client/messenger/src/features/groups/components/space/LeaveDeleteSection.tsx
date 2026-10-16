import { useRouter } from "expo-router";
import { useState } from "react";
import { useDeleteGroup, useLeaveGroup, type ReadyAccount } from "../../api";
import { chooseGroupView, useGroupView } from "../../hooks/useGroupView";
import type { GroupItem } from "../../requests";
import { deleteText, errorText } from "../../text";
import { LeaveDeleteView } from "./LeaveDeleteView";

/** Leaving or deleting the Space; afterwards the screen is left, and its tab with it. */
export function LeaveDeleteSection(
  props: r<{ account: ReadyAccount; group: GroupItem }>,
) {
  const router = useRouter();
  const view = useGroupView();
  const { group } = props;
  const owner = group.role === "owner";
  const leave = useLeaveGroup(props.account, group.groupId);
  const remove = useDeleteGroup(props.account, group.groupId);
  const [asking, setAsking] = useState(false);
  const showing = view.kind === "paid" && view.groupId === group.groupId;
  const done = (kind: string) => {
    if (kind === "not_authorized") return;
    if (showing) chooseGroupView({ kind: "all" });
    router.back();
  };
  const failed = owner ? remove : leave;
  return (
    <LeaveDeleteView
      name={group.name}
      owner={owner}
      asking={asking}
      busy={leave.isPending || remove.isPending}
      onAsk={() => setAsking(true)}
      onCancel={() => setAsking(false)}
      onConfirm={() => {
        setAsking(false);
        if (owner) remove.mutate(undefined, { onSuccess: done });
        else leave.mutate(undefined, { onSuccess: done });
      }}
      status={
        failed.isError
          ? errorText(failed.error)
          : owner
            ? deleteText(remove.data)
            : leave.data === "not_authorized"
              ? "You cannot leave this Space."
              : ""
      }
    />
  );
}
