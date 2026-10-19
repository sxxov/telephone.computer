import {
  AssignmentChangeResult,
  CreateGroupResult,
  InviteMembersResult,
  JoinGroupResult,
  ListGroupsResult,
  ReadSelectionResult,
} from "@common/contracts/http/groups";
import type { ControlDb } from "@server/common/control-db/client";
import type { ClusterUser } from "./two-replica-auth";
import { seedGroupChats, seedGroupGrant } from "./groups-fixture";
import {
  delivered,
  readContract,
  type LoadDriver,
  type Outcome,
  type PhaseKill,
} from "./two-replica-ops";

export type GroupPlan = {
  index: number;
  name: string;
  owner: ClusterUser;
  members: readonly ClusterUser[];
};
export type ClusterGroup = GroupPlan & { groupId: string };
export type Assignment = {
  user: ClusterUser;
  groupId: string;
  chatKey: string;
};

// Group 0 holds every user; the others take seeded sizes and members.
export function planGroups(
  driver: r<LoadDriver>,
  users: readonly ClusterUser[],
  sizes: readonly number[],
): GroupPlan[] {
  return sizes.map((size, index) => {
    const owner = users[index]!;
    const others = driver.shuffle(users.filter((user) => user !== owner));
    return {
      index,
      name: `Synthetic cluster group ${index}`,
      owner,
      members: others.slice(0, size - 1),
    };
  });
}

// Pilot grants and source chats have no public API yet; they are seeded as rows.
export async function seedGroupInputs(
  control: ControlDb,
  users: readonly ClusterUser[],
  plans: readonly GroupPlan[],
  chatsPerUser: number,
) {
  for (const plan of plans)
    await seedGroupGrant(
      control,
      plan.owner.userId,
      `cluster-grant-${plan.index}`,
    );
  const chats = new Map<string, readonly string[]>();
  for (const user of users)
    chats.set(
      user.userId,
      await seedGroupChats(control, user.userId, chatsPerUser),
    );
  return chats;
}

async function listGroups(user: r<ClusterUser>) {
  const response = delivered(
    await user.request("/v2/groups?limit=100"),
    "list groups",
  );
  const result = await readContract(response, 200, "list", ListGroupsResult);
  if (result.kind !== "listed" || result.next !== null)
    throw new Error("Group list must fit one page");
  return result.items;
}

export async function createGroups(
  driver: r<LoadDriver>,
  plans: readonly GroupPlan[],
  kill: PhaseKill,
) {
  const groups: ClusterGroup[] = [];
  await driver.phase(plans, kill, async (plan, killAt, armed) => {
    const groupId = await driver.write(
      {
        name: "create_group",
        send: (point) =>
          plan.owner.request("/v2/groups", {
            body: {
              operationId: `cluster-group-${plan.index}`,
              name: plan.name,
            },
            ...(point === undefined ? {} : { killAt: point }),
            ...(armed === undefined ? {} : { prefer: armed }),
          }),
        accept: async (response) => {
          const result = await readContract(
            response,
            201,
            "create_group",
            CreateGroupResult,
          );
          if (result.kind !== "created") throw new Error("Group not created");
          return result.groupId;
        },
        probe: async (): Promise<Outcome<string>> => {
          const item = (await listGroups(plan.owner)).find(
            (group) => group.name === plan.name,
          );
          if (item === undefined) return { kind: "not_happened" };
          if (item.role !== "owner") throw new Error("Group created partly");
          return { kind: "happened", value: item.groupId };
        },
      },
      killAt,
    );
    groups.push({ ...plan, groupId });
  });
  return groups.sort((left, right) => left.index - right.index);
}

async function invite(
  driver: r<LoadDriver>,
  group: r<ClusterGroup>,
  member: r<ClusterUser>,
) {
  return driver.write({
    name: "invite",
    send: () =>
      group.owner.request(`/v2/groups/${group.groupId}/invitations`, {
        body: { emails: [member.email], role: "member" },
      }),
    accept: async (response) => {
      const result = await readContract(
        response,
        201,
        "invite",
        InviteMembersResult,
      );
      if (result.kind !== "invited") throw new Error("Invitation refused");
      return result.invitations[0]!.invitationId;
    },
    // The id exists only in the lost response, so the owner invites the address again, which renews its invite.
    probe: () => Promise.resolve({ kind: "not_happened" }),
  });
}

export async function addMembers(
  driver: r<LoadDriver>,
  groups: readonly ClusterGroup[],
  kill: PhaseKill,
) {
  const items = groups.flatMap((group) =>
    group.members.map((member) => ({ group, member })),
  );
  await driver.phase(items, kill, async ({ group, member }, killAt) => {
    const invitationId = await invite(driver, group, member);
    await driver.write(
      {
        name: "join",
        send: (point) =>
          member.request(`/v2/groups/invitations/${invitationId}/accept`, {
            body: {},
            ...(point === undefined ? {} : { killAt: point }),
          }),
        accept: async (response) => {
          const result = await readContract(
            response,
            200,
            "join",
            JoinGroupResult,
          );
          if (result.kind !== "joined" || result.groupId !== group.groupId)
            throw new Error("Join was not acknowledged");
        },
        probe: async (): Promise<Outcome<undefined>> => {
          const item = (await listGroups(member)).find(
            (candidate) => candidate.groupId === group.groupId,
          );
          if (item === undefined) return { kind: "not_happened" };
          if (item.role !== "member") throw new Error("Join happened partly");
          return { kind: "happened", value: undefined };
        },
      },
      killAt,
    );
  });
}

export function planAssignments(
  driver: r<LoadDriver>,
  groups: readonly ClusterGroup[],
  users: readonly ClusterUser[],
  chats: ReadonlyMap<string, readonly string[]>,
): Assignment[] {
  return users.flatMap((user) => {
    const joined = groups.filter(
      (group) => group.owner === user || group.members.includes(user),
    );
    return (chats.get(user.userId) ?? []).map((chatKey) => ({
      user,
      chatKey,
      groupId: driver.pick(joined).groupId,
    }));
  });
}

async function selected(assignment: r<Assignment>) {
  const response = delivered(
    await assignment.user.request(
      `/v2/groups/${assignment.groupId}/selection?limit=100`,
    ),
    "selection",
  );
  const result = await readContract(
    response,
    200,
    "selection",
    ReadSelectionResult,
  );
  if (result.kind !== "selection" || result.next !== null)
    throw new Error("Selection must fit one page");
  return result.items.some((item) => item.chatKey === assignment.chatKey);
}

export async function assignChats(
  driver: r<LoadDriver>,
  assignments: readonly Assignment[],
  kill: PhaseKill,
) {
  await driver.phase(assignments, kill, async (assignment, killAt) => {
    await driver.write(
      {
        name: "assign",
        send: (point) =>
          assignment.user.request(
            `/v2/groups/${assignment.groupId}/assignments/${assignment.chatKey}`,
            {
              body: {},
              method: "PUT",
              ...(point === undefined ? {} : { killAt: point }),
            },
          ),
        accept: async (response) => {
          const result = await readContract(
            response,
            200,
            "assign",
            AssignmentChangeResult,
          );
          if (result.kind !== "changed") throw new Error("Chat not assigned");
        },
        probe: async (): Promise<Outcome<undefined>> =>
          (await selected(assignment))
            ? { kind: "happened", value: undefined }
            : { kind: "not_happened" },
      },
      killAt,
    );
  });
}
