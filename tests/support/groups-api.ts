import {
  CreateGroupResult,
  InviteMembersResult,
  JoinGroupResult,
} from "@common/contracts/http/groups";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import { spawnAuthApi } from "./auth-harness-process";
import { signInAs } from "./fake-provider";
import {
  groupUser,
  seedGroupChats,
  seedGroupGrant,
  seedGroupUsers,
} from "./groups-fixture";

export async function createFiftyMemberGroup() {
  const api = await spawnAuthApi();
  try {
    const users = await seedGroupUsers(api.control, 50);
    const requests = users.map(() => api.newSession());
    const signedIn = await Promise.all(
      users.map(async (user, index) => {
        const response = await signInAs(
          requests[index]!,
          groupUser(user.email),
        );
        await response.arrayBuffer();
        return response;
      }),
    );
    if (signedIn.some((response) => response.status !== 200))
      throw new Error("Group fixture member could not sign in");
    const owner = users[0]!;
    await seedGroupGrant(api.control, owner.userId, "fifty-member-grant");
    const response = await requests[0]!("/v2/groups", {
      operationId: "fifty-member-create",
      name: "Synthetic fifty member group",
    });
    if (response.status !== 201) {
      await response.body?.cancel();
      throw new Error("Group fixture creation was not acknowledged");
    }
    const created = parseResponse(CreateGroupResult, await response.json());
    if (created instanceof type.errors || created.kind !== "created")
      throw new Error("Group fixture creation response was invalid");
    const invited = await requests[0]!(
      `/v2/groups/${created.groupId}/invitations`,
      { emails: users.slice(1).map((user) => user.email), role: "member" },
    );
    if (invited.status !== 201) {
      await invited.body?.cancel();
      throw new Error("Group fixture invitation was not acknowledged");
    }
    const parsed = parseResponse(InviteMembersResult, await invited.json());
    if (parsed instanceof type.errors || parsed.kind !== "invited")
      throw new Error("Group fixture invitation response was invalid");
    const ids = new Map(
      parsed.invitations.map((invitation) => [
        invitation.email,
        invitation.invitationId,
      ]),
    );
    const joined = await Promise.all(
      users.slice(1).map(async (user, index) => {
        const response = await requests[index + 1]!(
          `/v2/groups/invitations/${ids.get(user.email.toLowerCase())!}/accept`,
          {},
        );
        if (response.status !== 200) {
          await response.body?.cancel();
          throw new Error("Group fixture join was not acknowledged");
        }
        const answer = parseResponse(JoinGroupResult, await response.json());
        if (answer instanceof type.errors || answer.kind !== "joined")
          throw new Error("Group fixture join response was invalid");
        return answer;
      }),
    );
    const chats = await seedGroupChats(api.control, owner.userId, 20);
    return { ...api, users, requests, created, joined, chats };
  } catch (error) {
    await api.cleanup();
    throw error;
  }
}
