import type { EmailMessage, EmailSender } from "@server/api/adapters/email";
import { createSendInviteEmailHandler } from "@server/api/jobs/send-invite-email";
import type { Job } from "@server/common/control-db/queries/jobs";
import type { ControlDb } from "@server/common/control-db/client";
import { createGroupQueries } from "@server/common/control-db/queries/groups";
import { expect, test } from "bun:test";
import { makeGroupProvisioning } from "../../support/group-provisioning";
import { makeGroupsFixture } from "../../support/groups-fixture";

// Invite emails (C137; the owner's answer of 2026-10-19): the batch that writes an invite enqueues its
// `send_invite_email` job, and the job claims, sends through the email port (a fake here) and marks the round
// sent, once, whatever retries.

type Fixture = Awaited<ReturnType<typeof makeGroupsFixture>>;

/** The fixture's groups with invite emails on: the jobs go through a real lifecycle on the same database. */
function withEmails(
  control: ControlDb,
  fixture: r<Pick<Fixture, "clock" | "logger">>,
) {
  const { jobs, provisioning } = makeGroupProvisioning(
    control,
    fixture.clock,
    fixture.logger,
  );
  const notified: string[] = [];
  const groups = createGroupQueries(
    control,
    fixture.clock,
    {
      invitationTtlMs: 10_000,
      inviteLinkTtlMs: 10,
      inviteLinkMaxUses: 2,
      requiredSchemaVersion: 1,
    },
    provisioning,
    {
      prepare: (invitationId, sentAt) =>
        jobs.prepare({
          kind: "send_invite_email",
          idempotencyKey: `send_invite_email:${invitationId}:${String(sentAt)}`,
          priority: 0,
          payload: { invitationId, sentAt },
        }),
      notify: (_prepared, result) => notified.push(result.kind),
    },
  );
  return { groups, notified };
}

/** A sender that records what it sent and answers what the test says. */
function fakeSender(
  answer: () => Promise<
    { kind: "sent" } | { kind: "rejected"; status: number }
  >,
) {
  const sent: { message: EmailMessage; key: string }[] = [];
  const sender: EmailSender = {
    send: async (message, key) => {
      sent.push({ message: { ...message }, key });
      return answer();
    },
  };
  return { sender, sent };
}

async function emailJobs(control: ControlDb): Promise<Job[]> {
  return (await control.db
    .selectFrom("jobs")
    .selectAll()
    .where("kind", "=", "send_invite_email")
    .orderBy("created_at")
    .execute()) as Job[];
}

const sentAnswer = () => Promise.resolve({ kind: "sent" as const });

test("the batch that writes the invites enqueues one email job each, naming the invite and not its address", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    const { groups, notified } = withEmails(fixture.control, fixture);
    const invited = await groups.invite(
      fixture.users[0]!.userId,
      group.groupId,
      { emails: ["mei@example.test", "ada@example.test"], role: "member" },
      fixture.signal,
    );
    if (invited.kind !== "invited") throw new Error(invited.kind);
    const jobs = await emailJobs(fixture.control);
    expect(jobs).toHaveLength(2);
    expect(notified).toEqual(["enqueued", "enqueued"]);
    const ids = invited.invitations.map((item) => item.invitationId).sort();
    expect(
      jobs
        .map(
          (job) =>
            (JSON.parse(job.payload) as { invitationId: string }).invitationId,
        )
        .sort(),
    ).toEqual(ids);
    expect(jobs.some((job) => job.payload.includes("@"))).toBe(false);
    // A full Space writes no invite, so no email job either.
    await fixture.control.run(
      fixture.control.db
        .updateTable("entitlements")
        .set({ seats: 1 })
        .where("group_id", "=", group.groupId),
    );
    expect(
      (
        await groups.invite(
          fixture.users[0]!.userId,
          group.groupId,
          { emails: ["late@example.test"], role: "member" },
          fixture.signal,
        )
      ).kind,
    ).toBe("seat_limit");
    expect(await emailJobs(fixture.control)).toHaveLength(2);
  } finally {
    await fixture.cleanup();
  }
});

test("the job sends the invite once and marks it, a retry sends nothing more, and a renewed invite is a new email", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    const { groups } = withEmails(fixture.control, fixture);
    const invite = () =>
      groups.invite(
        fixture.users[0]!.userId,
        group.groupId,
        { emails: ["mei@example.test"], role: "member" },
        fixture.signal,
      );
    await invite();
    const { sender, sent } = fakeSender(sentAnswer);
    const handle = createSendInviteEmailHandler(
      { sender, clock: fixture.clock, logger: fixture.logger },
      fixture.control,
    );
    const [job] = await emailJobs(fixture.control);
    expect(await handle(job!, fixture.signal)).toEqual({
      kind: "complete",
      resultSummary: { processedCount: 1 },
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.message.to).toBe("mei@example.test");
    expect(sent[0]!.message.subject).toBe(
      "Synthetic group member invited you to “Synthetic paid group” on telephone.computer",
    );
    expect(sent[0]!.message.text).toContain("telephone-computer://chats");
    expect(sent[0]!.key).toMatch(/^invite-email:.+:1000$/u);
    // The same job again (a retry after a crash past the mark) finds the round emailed and sends nothing.
    expect((await handle(job!, fixture.signal)).kind).toBe("complete");
    expect(sent).toHaveLength(1);
    fixture.clock.advance(5);
    await invite();
    const renewed = (await emailJobs(fixture.control)).at(-1)!;
    expect(renewed.id).not.toBe(job!.id);
    await handle(renewed, fixture.signal);
    expect(sent).toHaveLength(2);
    expect(sent[1]!.key).toMatch(/:1005$/u);
    expect(
      fixture.lines.some((line) => line.includes("mei@example.test")),
    ).toBe(false);
  } finally {
    await fixture.cleanup();
  }
});

test("an invite revoked or answered before its job runs is not emailed, and a refusal for good fails the job", async () => {
  const fixture = await makeGroupsFixture();
  try {
    const group = await fixture.createGroup();
    const { groups } = withEmails(fixture.control, fixture);
    const invited = await groups.invite(
      fixture.users[0]!.userId,
      group.groupId,
      { emails: ["mei@example.test", "ada@example.test"], role: "member" },
      fixture.signal,
    );
    if (invited.kind !== "invited") throw new Error(invited.kind);
    const revokedId = invited.invitations.find(
      (item) => item.email === "mei@example.test",
    )!.invitationId;
    await groups.revokeInvite(
      fixture.users[0]!.userId,
      group.groupId,
      revokedId,
      fixture.signal,
    );
    const refused = fakeSender(() =>
      Promise.resolve({ kind: "rejected" as const, status: 422 }),
    );
    const handle = createSendInviteEmailHandler(
      { sender: refused.sender, clock: fixture.clock, logger: fixture.logger },
      fixture.control,
    );
    const outcomes = [];
    for (const job of await emailJobs(fixture.control))
      outcomes.push({
        revoked: job.payload.includes(revokedId),
        outcome: await handle(job, fixture.signal),
      });
    expect(outcomes.find((one) => one.revoked)?.outcome).toEqual({
      kind: "complete",
      resultSummary: { processedCount: 0 },
    });
    expect(outcomes.find((one) => !one.revoked)?.outcome).toEqual({
      kind: "failed",
      errorCode: "email_rejected",
    });
    expect(refused.sent.map((one) => one.message.to)).toEqual([
      "ada@example.test",
    ]);
  } finally {
    await fixture.cleanup();
  }
});
