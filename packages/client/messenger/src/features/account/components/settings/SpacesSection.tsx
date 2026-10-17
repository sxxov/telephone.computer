import type { JoinGroupResult } from "@common/contracts/http/groups";
import { useRouter } from "expo-router";
import { useJoinGroup, useMembers, usePaidGroups } from "../../../groups/api";
import { tellOutcome } from "../../../groups/components/form/actions";
import { useConfirm } from "../../../groups/components/form/ConfirmHost";
import { nativeActions } from "../../../groups/components/form/native-actions";
import type { GroupItem } from "../../../groups/requests";
import { errorText } from "../../../groups/text";
import { useSignedInAccount, type SignedInAccount } from "../../api";
import { spaceSubtitle } from "../../settings-text";
import { JOIN_FAILED_TITLE, joinFailure } from "./join";
import { joinPrompt } from "./questions";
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

/** Says why a code did not work, in the system's alert; nothing when it worked. */
function tellFailure(reason: string | null): void {
  if (reason !== null) tellOutcome(nativeActions, JOIN_FAILED_TITLE, reason);
}

function Spaces(props: r<{ account: SignedInAccount }>) {
  const router = useRouter();
  const ask = useConfirm();
  const groups = usePaidGroups({ kind: "ready", account: props.account });
  const join = useJoinGroup(props.account);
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
      onJoin={() =>
        ask(
          joinPrompt((code: string) =>
            join.mutate(code, {
              // The prompt has closed, so a code that did not work is told in an alert of its own.
              onSuccess: (kind: JoinGroupResult["kind"]) =>
                tellFailure(joinFailure({ kind })),
              onError: (error: unknown) => tellFailure(joinFailure({ error })),
            }),
          ),
        )
      }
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
