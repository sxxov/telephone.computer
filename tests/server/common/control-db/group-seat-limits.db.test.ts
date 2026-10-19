import {
  openControlDb,
  type ControlDb,
} from "@server/common/control-db/client";
import { createGroupQueries } from "@server/common/control-db/queries/groups";
import { expect, test } from "bun:test";
import { entriesOf, headOf } from "../../../support/change-feed";
import { makeGroupProvisioning } from "../../../support/group-provisioning";
import { makeGroupsFixture } from "../../../support/groups-fixture";
import {
  makeStoreFixture,
  SIGNAL,
  snapshotOf,
} from "../../../support/store-billing-fixture";

// Seat limits (BP-02, C134): a Space's plan caps its members, its owner included. Joining by an email invitation or
// by an invite link, and sending an invitation or making a link, are refused with `seat_limit` once the members
// fill the seats, and nothing is spent by a refusal. A downgrade keeps every member and refuses the people after
// them until the count is under the limit again. The fixture's invitations last 10 ms of a clock that stays put.

type Fixture = Awaited<ReturnType<typeof makeGroupsFixture>>;
type Groups = Fixture["groups"];
/** What the helpers read of a fixture; its control database goes in on its own, as a handle. */
type Parts = r<Pick<Fixture, "users" | "signal" | "groups">>;
const LINKS = { ttlMs: 1000, maxUses: 10 };
const NONE = { eventId: null, groupId: null };

function setSeats(control: ControlDb, groupId: string, seats: number) {
  return control.db
    .updateTable("entitlements")
    .set({ seats })
    .where("group_id", "=", groupId)
    .execute();
}

const user = (fixture: Parts, index: number) => fixture.users[index]!;

/** The owner invites the person at `index`; the answer is the invitation or the refusal. */
async function invite(fixture: Parts, groupId: string, index: number) {
  const person = user(fixture, index);
  return fixture.groups.invite(
    user(fixture, 0).userId,
    groupId,
    { emails: [person.email], role: "member" },
    fixture.signal,
  );
}

async function token(fixture: Parts, groupId: string, index: number) {
  const invitation = await invite(fixture, groupId, index);
  if (invitation.kind !== "invited") throw new Error(invitation.kind);
  return `${INVITE}${invitation.invitations[0]!.invitationId}`;
}

async function makeLink(fixture: Parts, groupId: string) {
  const link = await fixture.groups.createInviteLink(
    user(fixture, 0).userId,
    groupId,
    fixture.signal,
  );
  if (link.kind !== "created") throw new Error(link.kind);
  return link.token;
}

/** What `token` answers: an invite's id behind this prefix, which `open` accepts, where a link's token is joined. */
const INVITE = "invite:";

/** The person at `index` accepts their invite (`token`) or opens a link's token. */
function open(
  fixture: Parts,
  index: number,
  code: string,
  groups: Groups = fixture.groups,
) {
  const person = user(fixture, index);
  return code.startsWith(INVITE)
    ? groups.acceptInvitation(
        person.userId,
        { email: person.email, emailVerified: true },
        code.slice(INVITE.length),
        fixture.signal,
      )
    : groups.join(person.userId, { token: code }, fixture.signal);
}

async function members(control: ControlDb, groupId: string) {
  return (
    await control.db
      .selectFrom("group_members")
      .select("tenant_id")
      .where("group_id", "=", groupId)
      .execute()
  ).length;
}

const epochOf = async (control: ControlDb) =>
  (
    await control.db
      .selectFrom("groups")
      .select("access_epoch")
      .executeTakeFirstOrThrow()
  ).access_epoch;

async function countRows(
  control: ControlDb,
  table: "group_invitations" | "group_invite_links",
) {
  return (await control.db.selectFrom(table).selectAll().execute()).length;
}

/** The overSeats of the Space as the person at `index` lists it. */
async function overSeats(fixture: Parts, index: number) {
  const page = await fixture.groups.list(user(fixture, index).userId, {
    limit: 10,
  });
  return page.items.map((item) => item.overSeats);
}

function peerOf(
  fixture: r<Pick<Fixture, "clock" | "logger">>,
  second: ControlDb,
) {
  return createGroupQueries(
    second,
    fixture.clock,
    {
      invitationTtlMs: 10,
      inviteLinkTtlMs: LINKS.ttlMs,
      inviteLinkMaxUses: LINKS.maxUses,
      requiredSchemaVersion: 1,
    },
    makeGroupProvisioning(second, fixture.clock, fixture.logger).provisioning,
  );
}

test("invitations, links and joins stop at the plan's seats, a refusal spends nothing, and a leave makes room again", async () => {
  const fixture = await makeGroupsFixture(6, 100, LINKS);
  try {
    const group = await fixture.createGroup();
    const { groupId } = group;
    await setSeats(fixture.control, groupId, 3);
    const early = await token(fixture, groupId, 3);
    const link = await makeLink(fixture, groupId);
    expect((await fixture.join(groupId, 1)).kind).toBe("joined");
    // The owner and two people fill three seats; the link and the invitation made while there was room are the
    // last ones left, and they are the ones that find the Space full.
    expect((await open(fixture, 2, link)).kind).toBe("joined");
    expect(await members(fixture.control, groupId)).toBe(3);
    const before = {
      epoch: await epochOf(fixture.control),
      feed: await headOf(fixture.control, user(fixture, 0).userId),
      invitations: await countRows(fixture.control, "group_invitations"),
      links: await countRows(fixture.control, "group_invite_links"),
    };

    expect(await invite(fixture, groupId, 4)).toEqual({ kind: "seat_limit" });
    expect(
      await fixture.groups.createInviteLink(
        user(fixture, 0).userId,
        groupId,
        fixture.signal,
      ),
    ).toEqual({ kind: "seat_limit" });
    expect(await open(fixture, 3, early)).toEqual({ kind: "seat_limit" });
    expect(await open(fixture, 4, link)).toEqual({ kind: "seat_limit" });
    // Nothing moved: no member, no epoch, no feed entry, no row for the refused invitation or link, and neither the
    // early invitation nor the link's use was spent.
    expect({
      epoch: await epochOf(fixture.control),
      feed: await headOf(fixture.control, user(fixture, 0).userId),
      invitations: await countRows(fixture.control, "group_invitations"),
      links: await countRows(fixture.control, "group_invite_links"),
    }).toEqual(before);
    expect(await members(fixture.control, groupId)).toBe(3);
    const consumed = await fixture.control.db
      .selectFrom("group_invitations")
      .select("consumed_at")
      .where("email", "=", user(fixture, 3).email)
      .executeTakeFirstOrThrow();
    expect(consumed.consumed_at).toBeNull();
    const uses = await fixture.control.db
      .selectFrom("group_link_joins")
      .select("tenant_id")
      .execute();
    expect(uses.map((row) => row.tenant_id)).toEqual([user(fixture, 2).userId]);
    // A member opening the link again takes no seat and is still told they are in.
    expect((await open(fixture, 2, link)).kind).toBe("existing");

    // One person leaves; the invitation that was refused now admits its person, and the Space is full again.
    expect(
      (
        await fixture.groups.leave(
          user(fixture, 1).userId,
          groupId,
          fixture.signal,
        )
      ).kind,
    ).toBe("changed");
    expect((await open(fixture, 3, early)).kind).toBe("joined");
    expect(await open(fixture, 4, link)).toEqual({ kind: "seat_limit" });
    expect(await members(fixture.control, groupId)).toBe(3);
  } finally {
    await fixture.cleanup();
  }
});

test("a member who redeems an invitation at the limit takes no further seat", async () => {
  const fixture = await makeGroupsFixture(4, 100, LINKS);
  try {
    const { groupId } = await fixture.createGroup();
    await setSeats(fixture.control, groupId, 2);
    const code = await token(fixture, groupId, 1);
    const link = await makeLink(fixture, groupId);
    expect((await open(fixture, 1, link)).kind).toBe("joined");
    expect(await invite(fixture, groupId, 2)).toEqual({ kind: "seat_limit" });
    // The Space is full, and the person it already holds is let through as the member they are.
    expect(await open(fixture, 1, code)).toMatchObject({ kind: "existing" });
    expect(await members(fixture.control, groupId)).toBe(2);
    const spent = await fixture.control.db
      .selectFrom("group_invitations")
      .select("consumed_by")
      .where("email", "=", user(fixture, 1).email)
      .executeTakeFirstOrThrow();
    expect(spent.consumed_by).toBe(user(fixture, 1).userId);
  } finally {
    await fixture.cleanup();
  }
});

test("clients racing for the last seats admit exactly the seats left, by invitation and by link", async () => {
  const fixture = await makeGroupsFixture(10, 100, LINKS);
  const second = await openControlDb({
    url: fixture.url,
    logger: fixture.logger,
  });
  try {
    const { groupId } = await fixture.createGroup();
    const peer = peerOf(fixture, second);
    await setSeats(fixture.control, groupId, 4);
    // Invitations hold no seat, so five can be sent while there is room, and five people open them together
    // through two clients of one database, as two API replicas would.
    const codes = await Promise.all(
      [1, 2, 3, 4, 5].map((index) => token(fixture, groupId, index)),
    );
    const byInvitation = await Promise.all(
      [1, 2, 3, 4, 5].map((index) =>
        open(
          fixture,
          index,
          codes[index - 1]!,
          index % 2 === 0 ? peer : fixture.groups,
        ),
      ),
    );
    expect(
      byInvitation.filter((result) => result.kind === "joined"),
    ).toHaveLength(3);
    expect(
      byInvitation.filter((result) => result.kind === "seat_limit"),
    ).toHaveLength(2);
    expect(await members(fixture.control, groupId)).toBe(4);
    // Each join moved the epoch once, and a refused one left its invitation unspent.
    expect(await epochOf(fixture.control)).toBe(2 + 3);
    const unspent = await fixture.control.db
      .selectFrom("group_invitations")
      .select("consumed_at")
      .where("consumed_at", "is", null)
      .execute();
    expect(unspent).toHaveLength(2);

    // One seat opens, and one link holds it against five people.
    const leaver =
      byInvitation.findIndex((result) => result.kind === "joined") + 1;
    await fixture.groups.leave(
      user(fixture, leaver).userId,
      groupId,
      fixture.signal,
    );
    const link = await makeLink(fixture, groupId);
    const byLink = await Promise.all(
      [1, 2, 3, 4, 5, 6].map((index) =>
        open(fixture, index, link, index % 2 === 0 ? peer : fixture.groups),
      ),
    );
    // The members who are in already are told so; the others race for the one seat.
    const outsiders = byLink.filter((result) => result.kind !== "existing");
    expect(outsiders.filter((result) => result.kind === "joined")).toHaveLength(
      1,
    );
    expect(
      outsiders.every(
        (result) => result.kind === "joined" || result.kind === "seat_limit",
      ),
    ).toBe(true);
    expect(await members(fixture.control, groupId)).toBe(4);
    const joins = await fixture.control.db
      .selectFrom("group_link_joins")
      .select("tenant_id")
      .execute();
    expect(joins).toHaveLength(1);
  } finally {
    await second.close();
    await fixture.cleanup();
  }
});

test("a downgrade keeps every member, tells their feeds, reads as overSeats, and refuses new people until the members are under the seats", async () => {
  const fixture = await makeStoreFixture(6);
  try {
    const { owner, control, store } = fixture;
    const { groupId } = await fixture.subscribeAndCreate(
      snapshotOf(owner, { plan: "team", productId: "space1.team" }),
    );
    for (const index of [1, 2, 3]) await fixture.join(groupId, index);
    const link = await makeLink(fixture, groupId);
    expect(await overSeats(fixture, 0)).toEqual([0]);
    const feeds = await Promise.all(
      [0, 1, 2, 3].map((index) => headOf(control, user(fixture, index).userId)),
    );

    // The store reports the Space's subscription on the Personal plan: one seat for four members.
    await store.apply(snapshotOf(owner, { eventAt: 2000 }), NONE, SIGNAL);
    expect(await members(control, groupId)).toBe(4);
    for (const index of [0, 1, 2, 3]) {
      expect(await overSeats(fixture, index)).toEqual([3]);
      expect(
        await entriesOf(control, user(fixture, index).userId, feeds[index]),
      ).toContainEqual({ kind: "group_entitlement", groupId });
    }
    expect(await invite(fixture, groupId, 4)).toEqual({ kind: "seat_limit" });
    expect(
      await fixture.groups.createInviteLink(owner, groupId, fixture.signal),
    ).toEqual({ kind: "seat_limit" });
    expect(await open(fixture, 4, link)).toEqual({ kind: "seat_limit" });

    // Removing members brings overSeats to 0, and the Space stays closed while its one seat is the owner's.
    for (const [index, over] of [
      [3, 2],
      [2, 1],
      [1, 0],
    ] as const) {
      const removed = await fixture.groups.removeMember(
        owner,
        groupId,
        user(fixture, index).userId,
        fixture.signal,
      );
      expect(removed.kind).toBe("changed");
      expect(await overSeats(fixture, 0)).toEqual([over]);
      expect(await open(fixture, 4, link)).toEqual({ kind: "seat_limit" });
    }

    // An upgrade gives the seats back, and the same link admits the person.
    await store.apply(
      snapshotOf(owner, {
        plan: "team",
        productId: "space1.team",
        eventAt: 3000,
      }),
      NONE,
      SIGNAL,
    );
    expect((await open(fixture, 4, link)).kind).toBe("joined");
    expect(await overSeats(fixture, 4)).toEqual([0]);
  } finally {
    await fixture.cleanup();
  }
});

test("over the seats, each leave brings the Space back until it is under the limit, then joins work again", async () => {
  const fixture = await makeGroupsFixture(7, 100, LINKS);
  try {
    const { groupId } = await fixture.createGroup();
    const link = await makeLink(fixture, groupId);
    for (const index of [1, 2, 3, 4]) await open(fixture, index, link);
    // Five members on a plan of three seats.
    await setSeats(fixture.control, groupId, 3);
    expect(await overSeats(fixture, 0)).toEqual([2]);
    expect(await overSeats(fixture, 4)).toEqual([2]);
    expect(await open(fixture, 5, link)).toEqual({ kind: "seat_limit" });

    // Leaving one (4 members, one over) and then another (3 members, none over) still leaves no room.
    for (const [index, over] of [
      [4, 1],
      [3, 0],
    ] as const) {
      await fixture.groups.leave(
        user(fixture, index).userId,
        groupId,
        fixture.signal,
      );
      expect(await overSeats(fixture, 0)).toEqual([over]);
      expect(await open(fixture, 5, link)).toEqual({ kind: "seat_limit" });
    }
    // A third leave leaves two members of three seats: the person who was refused joins with the same link.
    await fixture.groups.leave(
      user(fixture, 2).userId,
      groupId,
      fixture.signal,
    );
    expect((await open(fixture, 5, link)).kind).toBe("joined");
    expect(await members(fixture.control, groupId)).toBe(3);
    expect(await open(fixture, 6, link)).toEqual({ kind: "seat_limit" });
    expect(await overSeats(fixture, 0)).toEqual([0]);
  } finally {
    await fixture.cleanup();
  }
});
