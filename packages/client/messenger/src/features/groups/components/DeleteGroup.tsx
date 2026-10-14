import { useRouter } from "expo-router";
import { useState } from "react";
import { ConfirmAction, Status } from "../../account/components/Form";
import { useDeleteGroup, type ReadyAccount } from "../api";
import { chooseGroupView, useGroupView } from "../hooks/useGroupView";
import type { GroupItem } from "../requests";
import { deleteQuestion, deleteText, errorText } from "../text";

/**
 * The owner deletes a paid group for every member, after confirming. Free
 * groups are local filters and are not affected.
 */
export function DeleteGroup(
  props: r<{ account: ReadyAccount; group: GroupItem }>,
) {
  const router = useRouter();
  const view = useGroupView();
  const remove = useDeleteGroup(props.account, props.group.groupId);
  const [asking, setAsking] = useState(false);
  const { group } = props;
  const showing = view.kind === "paid" && view.groupId === group.groupId;
  return (
    <>
      <ConfirmAction
        label="Delete this group"
        question={deleteQuestion(group.name)}
        confirmLabel="Delete group for everyone"
        asking={asking}
        disabled={remove.isPending}
        onAsk={() => setAsking(true)}
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          remove.mutate(undefined, {
            onSuccess: (kind: string) => {
              if (kind === "not_authorized") return;
              if (showing) chooseGroupView({ kind: "all" });
              router.back();
            },
          });
        }}
      />
      <Status
        text={
          remove.isError ? errorText(remove.error) : deleteText(remove.data)
        }
      />
    </>
  );
}
