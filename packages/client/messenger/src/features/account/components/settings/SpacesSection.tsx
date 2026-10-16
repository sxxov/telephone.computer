import { useRouter } from "expo-router";
import { useState } from "react";
import { useJoinGroup, useMembers, usePaidGroups } from "../../../groups/api";
import type { GroupItem } from "../../../groups/requests";
import { errorText } from "../../../groups/text";
import { useSignedInAccount, type SignedInAccount } from "../../api";
import { joinText, spaceSubtitle } from "../../settings-text";
import { JoinSpaceDialog } from "./JoinSpaceDialog";
import { SpaceRowView, SpacesGroup } from "./SpacesGroup";

/** One Space: its role, its members read from the first page, and where it opens. */
function SpaceRow(props: r<{ account: SignedInAccount; group: GroupItem }>) {
  const router = useRouter();
  const members = useMembers(props.account, props.group.groupId);
  const counted =
    members.read.kind === "ready"
      ? { count: members.read.members.length, more: members.hasMore }
      : null;
  return (
    <SpaceRowView
      name={props.group.name}
      subtitle={spaceSubtitle(props.group, counted)}
      onOpen={() =>
        router.push({
          pathname: "/groups/[id]",
          params: { id: props.group.groupId },
        })
      }
    />
  );
}

/** Joining a Space with an invitation code, in a dialog. */
function useJoin(account: r<SignedInAccount>) {
  const join = useJoinGroup(account);
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState("");
  const close = () => {
    setOpen(false);
    join.reset();
  };
  return {
    show: () => setOpen(true),
    dialog: {
      open,
      code,
      onCode: setCode,
      status: join.isError ? errorText(join.error) : joinText(join.data),
      busy: join.isPending,
      onCancel: close,
      onJoin: () =>
        join.mutate(code.trim(), {
          onSuccess: (kind: string) => {
            if (kind !== "joined" && kind !== "existing") return;
            setCode("");
            close();
          },
        }),
    },
  };
}

function Spaces(props: r<{ account: SignedInAccount }>) {
  const router = useRouter();
  const groups = usePaidGroups({ kind: "ready", account: props.account });
  const joining = useJoin(props.account);
  return (
    <>
      <SpacesGroup
        state={groups.failed ? "failed" : groups.pending ? "loading" : "ready"}
        onRetry={groups.retry}
        more={
          groups.hasMore
            ? { loading: groups.loadingMore, onLoad: groups.loadMore }
            : null
        }
        onNew={() => router.push("/groups/new")}
        onJoin={joining.show}
      >
        {groups.items.map((group: r<GroupItem>) => (
          <SpaceRow key={group.groupId} account={props.account} group={group} />
        ))}
      </SpacesGroup>
      <JoinSpaceDialog {...joining.dialog} />
    </>
  );
}

/** The Spaces the signed-in person belongs to; nothing while nobody is signed in. */
export function SpacesSection() {
  const account = useSignedInAccount();
  return account === null ? null : <Spaces account={account} />;
}
