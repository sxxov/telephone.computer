import {
  CreateInviteLinkResult,
  ListInviteLinksResult,
} from "@common/contracts/http/group-invite-links";
import {
  CreateGroupResult,
  JoinGroupResult,
} from "@common/contracts/http/groups";
import { parseResponse } from "@common/contracts/parse-response";
import { type, type Type } from "arktype";
import { spawnAuthApi } from "./auth-harness-process";
import { signInAs } from "./fake-provider";
import { groupUser, seedGroupGrant, seedGroupUsers } from "./groups-fixture";

/** A response read through its contract; an answer the contract does not cover fails the test. */
export async function read<S extends Type>(schema: S, response: Response) {
  const body = parseResponse(schema, await response.json());
  if (
    body instanceof type.errors ||
    (body as { kind?: unknown }).kind === "unsupported"
  )
    throw new Error("Invalid group response");
  return { status: response.status, body: body as S["infer"] };
}

/**
 * An API with `userCount` signed-in users and a paid Space the first user
 * owns. Everyone else is outside it until a test lets them in.
 */
export async function makeLinkSpace(userCount: number) {
  const api = await spawnAuthApi();
  try {
    const users = await seedGroupUsers(api.control, userCount);
    const requests = users.map(() => api.newSession());
    const statuses = await Promise.all(
      users.map(async (user, index) => {
        const response = await signInAs(
          requests[index]!,
          groupUser(user.email),
        );
        await response.arrayBuffer();
        return response.status;
      }),
    );
    if (statuses.some((status) => status !== 200))
      throw new Error("Link fixture user could not sign in");
    await seedGroupGrant(api.control, users[0]!.userId, "link-space-grant");
    const created = await read(
      CreateGroupResult,
      await requests[0]!("/v2/groups", {
        operationId: "link-space",
        name: "Synthetic link space",
      }),
    );
    if (created.body.kind !== "created")
      throw new Error("Link fixture Space was not created");
    return { ...api, users, requests, groupId: created.body.groupId };
  } catch (error) {
    await api.cleanup();
    throw error;
  }
}

export type LinkSpace = Awaited<ReturnType<typeof makeLinkSpace>>;

/** The user at `index` makes a link in the Space. */
export function createLink(space: r<LinkSpace>, index: number) {
  return space.requests[index]!(
    `/v2/groups/${space.groupId}/invite-links`,
    {},
  ).then((response) => read(CreateInviteLinkResult, response));
}

export function listLinks(space: r<LinkSpace>, index: number, query = "") {
  return space.requests[index]!(
    `/v2/groups/${space.groupId}/invite-links${query}`,
  ).then((response) => read(ListInviteLinksResult, response));
}

/** The user at `index` opens a link's token. */
export function joinByLink(space: r<LinkSpace>, index: number, token: string) {
  return space.requests[index]!("/v2/groups/join", { token }).then((response) =>
    read(JoinGroupResult, response),
  );
}
