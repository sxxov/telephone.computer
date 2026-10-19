import { useRouter } from "expo-router";
import { useMembers, usePaidGroups } from "../../../groups/api";
import type { GroupItem } from "../../../groups/requests";
import { useSignedInAccount, type SignedInAccount } from "../../api";
import { spaceSubtitle } from "../../settings-text";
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

function Spaces(props: r<{ account: SignedInAccount }>) {
  const router = useRouter();
  const groups = usePaidGroups({ kind: "ready", account: props.account });
  return (
    <SpacesGroup
      state={groups.failed ? "failed" : groups.pending ? "loading" : "ready"}
      onRetry={groups.retry}
      more={
        groups.hasMore
          ? { loading: groups.loadingMore, onLoad: groups.loadMore }
          : null
      }
      onNew={() => router.push("/groups/new")}
    >
      {groups.items.map((group: r<GroupItem>) => (
        <SpaceRow key={group.groupId} account={props.account} group={group} />
      ))}
    </SpacesGroup>
  );
}

/** The Spaces the signed-in person belongs to; nothing while nobody is signed in. */
export function SpacesSection() {
  const account = useSignedInAccount();
  return account === null ? null : <Spaces account={account} />;
}
