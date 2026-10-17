import { useRouter } from "expo-router";
import { useDeleteGroup, useLeaveGroup, type ReadyAccount } from "../../api";
import { chooseGroupView, useGroupView } from "../../hooks/useGroupView";
import type { GroupItem } from "../../requests";
import { deleteText, errorText } from "../../text";
import { useConfirm } from "../../../../ui/form/ConfirmHost";
import { deleteSpaceQuestion, leaveQuestion } from "./confirmations";
import { LeaveDeleteView } from "./LeaveDeleteView";

/**
 * Leaving or deleting the Space, after a confirmation; afterwards the screen
 * is left, and its tab with it. A Space opened from a link has no screen
 * behind it, so Chats is where it goes then.
 */
export function LeaveDeleteSection(
  props: r<{ account: ReadyAccount; group: GroupItem }>,
) {
  const router = useRouter();
  const ask = useConfirm();
  const view = useGroupView();
  const { group } = props;
  const owner = group.role === "owner";
  const leave = useLeaveGroup(props.account, group.groupId);
  const remove = useDeleteGroup(props.account, group.groupId);
  const showing = view.kind === "paid" && view.groupId === group.groupId;
  const done = (kind: string) => {
    if (kind === "not_authorized") return;
    if (showing) chooseGroupView({ kind: "all" });
    if (router.canGoBack()) router.back();
    else router.replace("/chats");
  };
  const failed = owner ? remove : leave;
  return (
    <LeaveDeleteView
      owner={owner}
      busy={leave.isPending || remove.isPending}
      onAsk={() =>
        ask(
          owner
            ? deleteSpaceQuestion(group.name, () =>
                remove.mutate(undefined, { onSuccess: done }),
              )
            : leaveQuestion(group.name, () =>
                leave.mutate(undefined, { onSuccess: done }),
              ),
        )
      }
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
