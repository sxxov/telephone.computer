import { OpaqueId } from "@common/contracts/source";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMemo } from "react";
import { ListScreen } from "../../../ui";
import {
  useMembers,
  usePaidAccount,
  type ReadyAccount,
} from "../../groups/api";
import type { Member } from "../../groups/members";
import { accountText } from "../../groups/text";
import { useAssignments, useGroupMemories } from "../api";
import {
  ASSIGNMENT_WORDS,
  assignmentItems,
  listPlace,
  MEMORY_WORDS,
  rowsOf,
  type AssignmentItem,
} from "../browse";
import { MemoryHistoryList, SharedChatsList } from "../components/BrowserLists";

type RouteParams = {
  groupId?: string | string[];
  assignmentId?: string | string[];
};

/** Nothing to list: a shared-memories screen that cannot show memories, and why. */
const NO_ROWS: readonly string[] = [];

/**
 * A shared-memories screen that cannot show memories, and why, in the list's place: a short title that names the
 * state and, when there is something to do about it, the instruction as its body (`EmptyState`'s two roles, AD0-86).
 */
function MemoriesStatus(props: r<{ title: string; body?: string }>) {
  return (
    <ListScreen
      header={{ title: "Shared Memories", display: "inline" }}
      surface="page"
      items={NO_ROWS}
      keyOf={(row: string) => row}
      renderItem={() => <></>}
      empty={{
        icon: "memory",
        title: props.title,
        ...(props.body === undefined ? {} : { body: props.body }),
      }}
    />
  );
}

function SharedChats(props: r<{ account: ReadyAccount; groupId: string }>) {
  const router = useRouter();
  const assignments = useAssignments(props.account, props.groupId);
  const members = useMembers(props.account, props.groupId);
  const names = useMemo(
    () =>
      new Map(
        members.read.kind === "ready"
          ? members.read.members.map((member: r<Member>) => [
              member.memberTenantId,
              member.name,
            ])
          : [],
      ),
    [members.read],
  );
  return (
    <SharedChatsList
      list={assignments}
      items={assignmentItems(
        rowsOf(assignments.list),
        names,
        props.account.userId,
        Date.now(),
      )}
      place={listPlace(assignments, ASSIGNMENT_WORDS)}
      onOpen={(item: r<AssignmentItem>) =>
        router.push({
          pathname: "/memories/group",
          params: {
            groupId: props.groupId,
            assignmentId: item.assignment.assignmentId,
          },
        })
      }
    />
  );
}

function SharedMemories(
  props: r<{ account: ReadyAccount; groupId: string; assignmentId: string }>,
) {
  const memories = useGroupMemories(props.account, {
    groupId: props.groupId,
    assignmentId: props.assignmentId,
  });
  return (
    <MemoryHistoryList
      memories={memories}
      now={Date.now()}
      place={listPlace(memories, MEMORY_WORDS)}
    />
  );
}

/**
 * A paid group's shared memories (C17, C31) on the kit's list screen: the
 * chats members share (the chats themselves stay on their owners' phones),
 * then one chat's memories with their history, a page at a time.
 */
export function GroupMemoriesScreen() {
  const params = useLocalSearchParams<RouteParams>();
  const paid = usePaidAccount();
  if (!OpaqueId.allows(params.groupId))
    return (
      <MemoriesStatus
        title="No shared memories here"
        body="Open shared memories from a paid Space."
      />
    );
  if (paid.kind !== "ready")
    return <MemoriesStatus title={accountText(paid.kind)} />;
  return OpaqueId.allows(params.assignmentId) ? (
    <SharedMemories
      account={paid.account}
      groupId={params.groupId}
      assignmentId={params.assignmentId}
    />
  ) : (
    <SharedChats account={paid.account} groupId={params.groupId} />
  );
}
