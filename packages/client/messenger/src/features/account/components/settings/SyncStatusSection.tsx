import { useRouter } from "expo-router";
import { changePlanHref } from "../../../billing/plans-route";
import { usePaidAccount, usePaidGroups } from "../../../groups/api";
import type { GroupItem } from "../../../groups/requests";
import { errorText } from "../../../groups/text";
import { isUsableGroup } from "../../../groups/view";
import { useHistoryControl, useSpaceSyncStatus } from "../../../sync/api";
import { syncRow } from "../../../sync/usage-text";
import { SyncStatusGroup } from "./SyncStatusGroup";

/** One Space's group: nothing until its usage is read. Resume continues an auto-paused history, or ends the person's own pause. */
function SpaceSyncGroup(props: r<{ group: GroupItem }>) {
  const router = useRouter();
  const { group } = props;
  const status = useSpaceSyncStatus(group.groupId);
  const control = useHistoryControl(group.groupId);
  if (status === null) return null;
  const row = syncRow(status, group.role === "owner");
  return (
    <SyncStatusGroup
      space={group.name}
      row={row}
      resuming={control.isPending}
      onResume={() => {
        if (row.resume !== null) control.mutate(row.resume);
      }}
      onUpgrade={() => router.push(changePlanHref(group.groupId))}
      failure={control.isError ? errorText(control.error) : ""}
    />
  );
}

/** The sync status of each of the person's active Spaces, between Chat apps and Devices. */
export function SyncStatusSection() {
  const groups = usePaidGroups(usePaidAccount());
  return (
    <>
      {groups.items.filter(isUsableGroup).map((group: r<GroupItem>) => (
        <SpaceSyncGroup key={group.groupId} group={group} />
      ))}
    </>
  );
}
