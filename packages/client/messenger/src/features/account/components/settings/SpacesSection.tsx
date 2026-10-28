import { useRouter } from "expo-router";
import { useMembers, usePaidGroups } from "../../../groups/api";
import type { GroupItem } from "../../../groups/requests";
import { useSignedInAccount, type SignedInAccount } from "../../api";
import { useRememberedTally } from "../../../last-known";
import { spaceSubtitle } from "../../settings-text";
import { pendingRead } from "./pendingRead";
import { SpaceRowView, SpacesGroup } from "./SpacesGroup";

/** One Space: its role, its members read from the first page, and where it opens. */
function SpaceRow(props: r<{ account: SignedInAccount; group: GroupItem }>) {
  const router = useRouter();
  const members = useMembers(props.account, props.group.groupId);
  const read =
    members.read.kind === "ready"
      ? { count: members.read.members.length, more: members.hasMore }
      : null;
  // The count the phone last had draws until the read answers, so the subtitle is whole from the first frame.
  const counted = useRememberedTally(`space.${props.group.groupId}`, read);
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
      read={groups}
      space={(group: r<GroupItem>) => (
        <SpaceRow key={group.groupId} account={props.account} group={group} />
      )}
      onNew={() => router.push("/groups/new")}
    />
  );
}

/**
 * The Spaces the signed-in person belongs to; nothing while nobody is signed in. While the account is still being read
 * (`checking`) the group holds its place with its placeholder rows (the groups under it do not move down).
 */
export function SpacesSection(props: r<{ checking: boolean }>) {
  const account = useSignedInAccount();
  const router = useRouter();
  if (account !== null) return <Spaces account={account} />;
  return props.checking ? (
    <SpacesGroup
      read={pendingRead<GroupItem>()}
      space={() => <></>}
      onNew={() => router.push("/groups/new")}
    />
  ) : null;
}
