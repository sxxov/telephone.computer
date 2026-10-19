import {
  DeclineInvitationResult,
  InviteMembersResult,
  JoinGroupResult,
  ListGroupInvitationsResult,
  ReceivedInvitationsResult,
} from "@common/contracts/http/groups";
import { expect, test } from "bun:test";
import {
  makeLinkSpace,
  read,
  type LinkSpace,
} from "../../support/groups-http-links";

// Invites matched to the invitee's sign-in email over HTTP (C137): the owner invites addresses as the Space is
// made, each invitee's app lists the invites for the address they signed in with, and accepts (within the plan's
// seats, C134) or declines one. No email is sent, and no address reaches a log line.

const inviteAll = (space: r<LinkSpace>, emails: readonly string[]) =>
  space.requests[0]!(`/v2/groups/${space.groupId}/invitations`, {
    emails,
    role: "member",
  });

const received = (space: r<LinkSpace>, index: number) =>
  space.requests[index]!("/v2/groups/invitations").then((response) =>
    read(ReceivedInvitationsResult, response),
  );

const answer = (
  space: r<LinkSpace>,
  index: number,
  invitationId: string,
  action: "accept" | "decline",
) =>
  space.requests[index]!(
    `/v2/groups/invitations/${invitationId}/${action}`,
    {},
  );

test("the invites a new Space sends show to each invitee's sign-in address, and accepting joins within the seats", async () => {
  const space = await makeLinkSpace(4);
  try {
    // The addresses as typed: the boundary trims and lowers them, and one repeated address is one invite.
    const typed = [" Group-User-1@Example.TEST", space.users[2]!.email];
    const sent = await read(
      InviteMembersResult,
      await inviteAll(space, [...typed, space.users[2]!.email]),
    );
    expect(sent.status).toBe(201);
    if (sent.body.kind !== "invited") throw new Error(sent.body.kind);
    expect(sent.body.invitations.map((item) => item.email).sort()).toEqual([
      space.users[1]!.email,
      space.users[2]!.email,
    ]);
    const listed = await read(
      ListGroupInvitationsResult,
      await space.requests[0]!(`/v2/groups/${space.groupId}/invitations`),
    );
    expect(listed.body.kind === "listed" && listed.body.items.length).toBe(2);

    const mine = await received(space, 1);
    expect(mine.status).toBe(200);
    expect(mine.body.items).toHaveLength(1);
    expect(mine.body.items[0]).toMatchObject({
      groupId: space.groupId,
      spaceName: "Synthetic link space",
      role: "member",
    });
    expect((await received(space, 3)).body.items).toEqual([]);
    const id = mine.body.items[0]!.invitationId;
    // Someone else cannot accept or decline it.
    expect((await answer(space, 3, id, "accept")).status).toBe(403);
    expect((await answer(space, 3, id, "decline")).status).toBe(403);

    const joined = await read(
      JoinGroupResult,
      await answer(space, 1, id, "accept"),
    );
    expect(joined).toMatchObject({
      status: 200,
      body: { kind: "joined", groupId: space.groupId },
    });
    expect((await received(space, 1)).body.items).toEqual([]);
    expect(
      space.lines.some((line) =>
        space.users.some((user) => line.includes(user.email)),
      ),
    ).toBe(false);
    expect(space.lines.some((line) => line.includes("Example.TEST"))).toBe(
      false,
    );
  } finally {
    await space.cleanup();
  }
});

test("an invitee declines, and a full Space refuses both new invites and an accept", async () => {
  const space = await makeLinkSpace(4);
  try {
    const sent = await read(
      InviteMembersResult,
      await inviteAll(
        space,
        space.users.slice(1).map((user) => user.email),
      ),
    );
    if (sent.body.kind !== "invited") throw new Error(sent.body.kind);
    const idOf = async (index: number) =>
      (await received(space, index)).body.items[0]!.invitationId;

    const declined = await read(
      DeclineInvitationResult,
      await answer(space, 3, await idOf(3), "decline"),
    );
    expect(declined).toEqual({ status: 200, body: { kind: "declined" } });
    expect((await received(space, 3)).body.items).toEqual([]);

    await space.control.db
      .updateTable("entitlements")
      .set({ seats: 2 })
      .where("group_id", "=", space.groupId)
      .execute();
    const pending = await idOf(2);
    expect(
      (
        await read(
          JoinGroupResult,
          await answer(space, 1, await idOf(1), "accept"),
        )
      ).body.kind,
    ).toBe("joined");
    // The owner and one member fill the two seats.
    expect(
      await read(JoinGroupResult, await answer(space, 2, pending, "accept")),
    ).toEqual({ status: 403, body: { kind: "seat_limit" } });
    expect(
      await read(
        InviteMembersResult,
        await inviteAll(space, ["late@example.test"]),
      ),
    ).toEqual({ status: 403, body: { kind: "seat_limit" } });
    // The refused invite is not spent: it waits until the Space has room.
    expect((await received(space, 2)).body.items).toHaveLength(1);
    expect(
      await inviteAll(space, ["not an address"]).then(
        (response) => response.status,
      ),
    ).toBe(400);
  } finally {
    await space.cleanup();
  }
});
