import { useRouter } from "expo-router";
import { changePlanHref } from "../../../billing/plans-route";
import { useHistoryControl, useSpaceSyncStatus } from "../../../sync/api";
import { historyBanner } from "../../../sync/usage-text";
import type { GroupItem } from "../../requests";
import { seatsBanner } from "../../seats";
import { errorText } from "../../text";
import { SpaceBannersView } from "./SpaceBannersView";

/**
 * The top of the Space screen's banners from the app's data (C134): the seats banner from the Space's read, the
 * history banner from its usage and this phone's sync. Keep paused is the person's own pause, which stays until
 * they resume it; Continue lets the Space's history use the rest of the month.
 */
export function SpaceBannersSection(props: r<{ group: GroupItem }>) {
  const router = useRouter();
  const { group } = props;
  const status = useSpaceSyncStatus(group.groupId);
  const control = useHistoryControl(group.groupId);
  return (
    <SpaceBannersView
      seats={seatsBanner(group)}
      onUpgrade={() => router.push(changePlanHref(group.groupId))}
      history={historyBanner(status)}
      historyBusy={
        control.isPending
          ? control.variables === "continue"
            ? "continue"
            : "pause"
          : null
      }
      onContinue={() => control.mutate("continue")}
      onKeepPaused={() => control.mutate("pause")}
      historyFailure={control.isError ? errorText(control.error) : ""}
    />
  );
}
