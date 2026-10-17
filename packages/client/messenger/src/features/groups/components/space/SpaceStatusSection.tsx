import { useRouter } from "expo-router";
import { useStoreBilling } from "../../../billing/useStoreBilling";
import { useSpaceMemoryProgress } from "../../../sync/api";
import type { ReadyAccount } from "../../api";
import type { GroupItem } from "../../requests";
import { nativeActions } from "../../../../ui/form/native-actions";
import { resubscribeAndTell, resubscribeRow } from "./resubscribe";
import { SpaceStatusView } from "./SpaceStatusView";

/**
 * The top of the Space screen from the app's data: its status, how far its
 * messages have been read for memories (C131), the way to its memories, and
 * the owner's Resubscribe on a paused Space.
 */
export function SpaceStatusSection(
  props: r<{ account: ReadyAccount; group: GroupItem }>,
) {
  const router = useRouter();
  const { group } = props;
  const progress = useSpaceMemoryProgress(group.groupId);
  const billing = useStoreBilling({ kind: "ready", account: props.account });
  return (
    <SpaceStatusView
      status={group.status}
      progress={progress}
      onMemories={() =>
        router.push({
          pathname: "/memories/group",
          params: { groupId: group.groupId },
        })
      }
      resubscribe={resubscribeRow(group, billing, () => {
        void resubscribeAndTell(billing, group.groupId, nativeActions);
      })}
    />
  );
}
