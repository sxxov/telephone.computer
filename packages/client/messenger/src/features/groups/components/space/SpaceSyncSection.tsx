import { useRouter } from "expo-router";
import { changePlanHref } from "../../../billing/plans-route";
import { useHistoryControl, useSpaceSyncRead } from "../../../sync/api";
import { syncRow } from "../../../sync/usage-text";
import type { GroupItem } from "../../requests";
import { errorText } from "../../text";
import { SpaceSyncView } from "./SpaceSyncView";

/**
 * The Space's sync status from the app's data (C134), on its screen: laid out from the first frame, whatever the
 * Space's usage says (the phone's last answer draws at once; with none, the group is a placeholder row that the status
 * takes in place), so it is never inserted between sections already in view (C146). Resume continues an auto-paused
 * history, or ends the person's own pause.
 */
export function SpaceSyncSection(props: r<{ group: GroupItem }>) {
  const router = useRouter();
  const { group } = props;
  const read = useSpaceSyncRead(group.groupId);
  const control = useHistoryControl(group.groupId);
  const row =
    read.status === null ? null : syncRow(read.status, group.role === "owner");
  return (
    <SpaceSyncView
      row={row}
      failed={read.failed}
      onRetry={read.retry}
      resuming={control.isPending}
      onResume={() => {
        if (row !== null && row.resume !== null) control.mutate(row.resume);
      }}
      onUpgrade={() => router.push(changePlanHref(group.groupId))}
      failure={control.isError ? errorText(control.error) : ""}
    />
  );
}
