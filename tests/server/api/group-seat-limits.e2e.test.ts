import {
  InviteMembersResult,
  JoinGroupResult,
  ListGroupsResult,
  MembershipChangeResult,
} from "@common/contracts/http/groups";
import { expect, test } from "bun:test";
import {
  createLink,
  joinByLink,
  makeLinkSpace,
  read,
  type LinkSpace,
} from "../../support/groups-http-links";

// Seat limits over HTTP (BP-02, C134): the routes refuse an invitation, a link and a join once the Space's members
// fill the seats of its plan, and the Space list says how many members a downgrade left beyond them.

const setSeats = (space: r<LinkSpace>, seats: number) =>
  space.control.db
    .updateTable("entitlements")
    .set({ seats })
    .where("group_id", "=", space.groupId)
    .execute();

const invite = (space: r<LinkSpace>, owner: number, person: number) =>
  space.requests[owner]!(`/v2/groups/${space.groupId}/invitations`, {
    emails: [space.users[person]!.email],
    role: "member",
  }).then((response) => read(InviteMembersResult, response));

/** The person at `index` accepts the invite sent to their address. */
const redeem = (space: r<LinkSpace>, index: number, invitationId: string) =>
  space.requests[index]!(
    `/v2/groups/invitations/${invitationId}/accept`,
    {},
  ).then((response) => read(JoinGroupResult, response));

async function overSeats(space: r<LinkSpace>, index: number) {
  const listed = await read(
    ListGroupsResult,
    await space.requests[index]!("/v2/groups"),
  );
  if (listed.body.kind !== "listed") throw new Error("Expected groups");
  return listed.body.items
    .filter((item) => item.groupId === space.groupId)
    .map((item) => item.overSeats);
}

test("a Space at its plan's seats refuses invitations, links and joins, and the refusal is logged and spends nothing", async () => {
  const space = await makeLinkSpace(5);
  try {
    await setSeats(space, 3);
    expect(await overSeats(space, 0)).toEqual([0]);
    const link = await createLink(space, 0);
    if (link.body.kind !== "created") throw new Error("Expected a link");
    const { token } = link.body;
    const invited = await invite(space, 0, 1);
    if (invited.body.kind !== "invited") throw new Error("Expected an invite");
    expect(invited.status).toBe(201);
    expect(
      (await redeem(space, 1, invited.body.invitations[0]!.invitationId)).body
        .kind,
    ).toBe("joined");
    expect((await joinByLink(space, 2, token)).body.kind).toBe("joined");

    // Owner and two members fill the three seats.
    expect(await invite(space, 0, 3)).toEqual({
      status: 403,
      body: { kind: "seat_limit" },
    });
    expect(await createLink(space, 0)).toEqual({
      status: 403,
      body: { kind: "seat_limit" },
    });
    expect(await joinByLink(space, 3, token)).toEqual({
      status: 403,
      body: { kind: "seat_limit" },
    });
    // The person the Space holds is still let through as a member, and nobody was added.
    expect((await joinByLink(space, 2, token)).body.kind).toBe("existing");
    const stored = await space.control.db
      .selectFrom("group_members")
      .select("tenant_id")
      .where("group_id", "=", space.groupId)
      .execute();
    expect(stored).toHaveLength(3);
    expect(
      space.lines.filter(
        (line) =>
          line.includes("group.request") && line.includes('"seat_limit"'),
      ),
    ).toHaveLength(3);
    expect(space.lines.some((line) => line.includes(token))).toBe(false);
  } finally {
    await space.cleanup();
  }
});

test("a downgrade keeps the members and reads as overSeats to each, and the Space admits a person again once its members are under the seats", async () => {
  const space = await makeLinkSpace(6);
  try {
    const base = `/v2/groups/${space.groupId}`;
    const link = await createLink(space, 0);
    if (link.body.kind !== "created") throw new Error("Expected a link");
    const { token } = link.body;
    for (const index of [1, 2, 3])
      expect((await joinByLink(space, index, token)).body.kind).toBe("joined");
    // The plan drops to two seats under four members: nobody is removed, and everyone reads the excess.
    await setSeats(space, 2);
    for (const index of [0, 1, 3])
      expect(await overSeats(space, index)).toEqual([2]);
    expect((await joinByLink(space, 4, token)).body).toEqual({
      kind: "seat_limit",
    });

    const removed = await space.requests[0]!(
      `${base}/members/${space.users[3]!.userId}`,
      {},
      "DELETE",
    );
    expect((await read(MembershipChangeResult, removed)).body.kind).toBe(
      "changed",
    );
    expect(await overSeats(space, 0)).toEqual([1]);
    // A member leaves: two members, two seats, no excess and still no room.
    const left = await space.requests[2]!(`${base}/leave`, {});
    expect((await read(MembershipChangeResult, left)).body.kind).toBe(
      "changed",
    );
    expect(await overSeats(space, 0)).toEqual([0]);
    expect((await joinByLink(space, 4, token)).body.kind).toBe("seat_limit");
    // Another leaves: one seat is free, and the same link admits the person who was refused.
    const second = await space.requests[1]!(`${base}/leave`, {});
    expect((await read(MembershipChangeResult, second)).body.kind).toBe(
      "changed",
    );
    expect((await joinByLink(space, 4, token)).body.kind).toBe("joined");
    expect(await overSeats(space, 4)).toEqual([0]);
  } finally {
    await space.cleanup();
  }
});
