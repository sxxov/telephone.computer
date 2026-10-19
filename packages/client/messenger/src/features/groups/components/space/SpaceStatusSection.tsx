import { useRouter } from "expo-router";
import { changePlanHref } from "../../../billing/plans-route";
import { useSpaceSubscription } from "../../../billing/useSpaceSubscription";
import { useStoreBilling } from "../../../billing/useStoreBilling";
import { useSpaceMemoryProgress, useSpaceSyncStatus } from "../../../sync/api";
import { nativeActions } from "../../../../ui/form/native-actions";
import { useMembers, type ReadyAccount } from "../../api";
import type { GroupItem } from "../../requests";
import { spacePlanRow } from "../../space-plan";
import { resubscribeAndTell, resubscribeRow } from "./resubscribe";
import { SpaceStatusView } from "./SpaceStatusView";

/**
 * The top of the Space screen from the app's data (C137): the plan row from the subscription that funds the Space,
 * its members and its month's usage; how far its messages have been read for memories (C131); the way to its
 * memories; and the owner's Resubscribe on a paused Space.
 */
export function SpaceStatusSection(
  props: r<{ account: ReadyAccount; group: GroupItem }>,
) {
  const router = useRouter();
  const { group } = props;
  const progress = useSpaceMemoryProgress(group.groupId);
  const billing = useStoreBilling({ kind: "ready", account: props.account });
  const { subscription, loading } = useSpaceSubscription(group.groupId);
  const members = useMembers(props.account, group.groupId);
  const usage = useSpaceSyncStatus(group.groupId);
  const plan = spacePlanRow({
    status: group.status,
    subscription,
    reading: loading,
    plan: group.plan ?? null,
    members: members.read.kind === "ready" ? members.read.members.length : null,
    messages:
      usage === null
        ? null
        : {
            used: Math.max(0, usage.figures.quota - usage.figures.quotaLeft),
            quota: usage.figures.quota,
          },
  });
  return (
    <SpaceStatusView
      plan={plan}
      onPlan={
        group.role === "owner"
          ? () => router.push(changePlanHref(group.groupId))
          : null
      }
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
