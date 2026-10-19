import { useRouter } from "expo-router";
import { changePlanHref } from "../../../billing/plans-route";
import { useHistoryControl, useSpaceSyncStatus } from "../../../sync/api";
import { syncRow } from "../../../sync/usage-text";
import type { GroupItem } from "../../requests";
import { errorText } from "../../text";
import { SpaceSyncView } from "./SpaceSyncView";

/**
 * The Space's sync status from the app's data (C134), on its screen: nothing until its usage is read. Resume
 * continues an auto-paused history, or ends the person's own pause.
 */
export function SpaceSyncSection(props: r<{ group: GroupItem }>) {
  const router = useRouter();
  const { group } = props;
  const status = useSpaceSyncStatus(group.groupId);
  const control = useHistoryControl(group.groupId);
  if (status === null) return null;
  const row = syncRow(status, group.role === "owner");
  return (
    <SpaceSyncView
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
