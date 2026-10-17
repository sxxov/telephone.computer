import { errorText } from "../../groups/text";
import { useHistoryControl, useSpaceSyncStatus } from "../api";
import { historyBanner } from "../usage-text";
import { HistoryNotice } from "./HistoryNotice";

/**
 * The history banner of the Space whose Chats tab is open (C134): nothing unless its history paused itself to
 * save usage. Keep paused is the person's own pause, which stays until they resume it in Settings.
 */
export function SpaceHistoryNotice(props: r<{ groupId: string }>) {
  const status = useSpaceSyncStatus(props.groupId);
  const control = useHistoryControl(props.groupId);
  const banner = historyBanner(status);
  if (banner === null) return null;
  return (
    <HistoryNotice
      banner={banner}
      busy={
        control.isPending
          ? control.variables === "continue"
            ? "continue"
            : "pause"
          : null
      }
      onContinue={() => control.mutate("continue")}
      onKeepPaused={() => control.mutate("pause")}
      failure={control.isError ? errorText(control.error) : ""}
    />
  );
}
