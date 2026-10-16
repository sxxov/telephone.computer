import { useRouter } from "expo-router";
import { useState } from "react";
import {
  useCreateGroup,
  useJoinGroup,
  useMembers,
  usePaidGroups,
  usePendingCreation,
} from "../../../groups/api";
import type { CreationOutcome } from "../../../groups/creation";
import type { GroupItem } from "../../../groups/requests";
import { creationText, errorText } from "../../../groups/text";
import { useSignedInAccount, type SignedInAccount } from "../../api";
import { joinText, spaceSubtitle } from "../../settings-text";
import { SpaceDialogs, type SpaceDialog } from "./SpaceDialogs";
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

/**
 * Starting a Space by name and joining one with an invitation code. An
 * unconfirmed creation is kept on this phone and retried with the same
 * operation id (C46: a Space is always created new, never converted).
 */
function useSpaceActions(account: r<SignedInAccount>) {
  const router = useRouter();
  const pending = usePendingCreation(account);
  const create = useCreateGroup(account);
  const join = useJoinGroup(account);
  const [open, setOpen] = useState<SpaceDialog>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const intent = pending.data ?? null;
  const close = () => {
    setOpen(null);
    create.reset();
    join.reset();
  };
  const status =
    open === "new"
      ? create.isError
        ? errorText(create.error)
        : create.data === undefined
          ? ""
          : creationText(create.data)
      : join.isError
        ? errorText(join.error)
        : joinText(join.data);
  return {
    open,
    show: setOpen,
    dialogs: {
      open,
      name,
      onName: setName,
      code,
      onCode: setCode,
      pendingName: intent === null ? null : intent.name,
      status,
      busy: create.isPending || join.isPending || pending.isPending,
      onCancel: close,
      onCreate: () =>
        create.mutate(intent?.name ?? name, {
          onSuccess: (outcome: r<CreationOutcome>) => {
            if (outcome.kind !== "created") return;
            setName("");
            close();
            router.push({
              pathname: "/groups/[id]",
              params: { id: outcome.groupId },
            });
          },
        }),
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
  const groups = usePaidGroups({ kind: "ready", account: props.account });
  const actions = useSpaceActions(props.account);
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
        onNew={() => actions.show("new")}
        onJoin={() => actions.show("join")}
      >
        {groups.items.map((group: r<GroupItem>) => (
          <SpaceRow key={group.groupId} account={props.account} group={group} />
        ))}
      </SpacesGroup>
      <SpaceDialogs {...actions.dialogs} />
    </>
  );
}

/** The Spaces the signed-in person belongs to; nothing while nobody is signed in. */
export function SpacesSection() {
  const account = useSignedInAccount();
  return account === null ? null : <Spaces account={account} />;
}
