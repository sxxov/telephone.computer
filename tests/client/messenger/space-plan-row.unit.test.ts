import { expect, test } from "bun:test";
import { spacePlanRow } from "../../../packages/client/messenger/src/features/groups/space-plan";
import {
  invitationQuestion,
  joinAnswerText,
} from "../../../packages/client/messenger/src/features/groups/text";

// The Space's plan row (C137: the whole plan, not "Active") and the words of an invite waiting for this person.

const RENEWS = Date.UTC(2026, 10, 3, 12);
const subscription = {
  plan: "team",
  slot: 1,
  store: "google_play",
  state: "active",
  accessUntil: RENEWS,
  pendingPlan: null,
} as const;

test("the plan row names the plan and gives the seats used, the month's messages and the renewal, a fact a line", () => {
  expect(
    spacePlanRow(
      {
        status: "active",
        subscription,
        reading: false,
        plan: "team",
        members: 3,
        messages: { used: 12_000, quota: 1_000_000 },
      },
      "UTC",
    ),
  ).toEqual({
    title: "Team plan",
    subtitle: "3 of 10 seats used\n12K of 1M messages this month\nRenews Nov 3",
    icon: "people",
  });
});

test("a downgrade waiting for the renewal, a payment the store retries, and an ended plan each say so", () => {
  const facts = {
    status: "active" as const,
    reading: false,
    plan: "team" as const,
    members: 1,
    messages: null,
  };
  expect(
    spacePlanRow(
      { ...facts, subscription: { ...subscription, pendingPlan: "personal" } },
      "UTC",
    ).subtitle,
  ).toBe("1 of 10 seats used\n\u00A0\nChanges to Personal on Nov 3");
  expect(
    spacePlanRow(
      { ...facts, subscription: { ...subscription, state: "grace" } },
      "UTC",
    ).subtitle,
  ).toContain("Payment pending in the store · Access until Nov 3");
  expect(
    spacePlanRow(
      {
        ...facts,
        status: "paused",
        subscription: { ...subscription, state: "lapsed" },
      },
      "UTC",
    ).subtitle,
  ).toBe(
    "Paused: AI and sharing are off until the Space is paid again.\n1 of 10 seats used\n\u00A0\nEnded Nov 3",
  );
});

test("a Space on an operator's pilot grant keeps its plan's name as the title and says so in the renewal's line, with the plan's seats", () => {
  const pilot = {
    status: "active" as const,
    subscription: null,
    reading: false,
    members: 1,
    messages: { used: 21, quota: 1_000_000 },
  };
  expect(spacePlanRow({ ...pilot, plan: "team" })).toEqual({
    title: "Team plan",
    subtitle:
      "1 of 10 seats used\n21 of 1M messages this month\nPilot access, no renewal",
    icon: "people",
  });
  expect(spacePlanRow({ ...pilot, plan: "company" }).title).toBe(
    "Company plan",
  );
  // An enterprise plan is the operator's own: it keeps its name, with the members alone and no renewal line.
  expect(spacePlanRow({ ...pilot, plan: "enterprise" })).toMatchObject({
    title: "Enterprise plan",
    subtitle: "1 member\n21 of 1M messages this month",
    icon: "space",
  });
  // Until the subscriptions are read a store might still fund it: the title is the same and the renewal's line is held,
  // so nothing is corrected when the read ends (the line takes its words in place).
  const reading = spacePlanRow({ ...pilot, plan: "team", reading: true });
  expect(reading.title).toBe("Team plan");
  expect(reading.subtitle).toBe(
    "1 of 10 seats used\n21 of 1M messages this month\n\u00A0",
  );
});

test("a Space whose plan the server does not say: the row says Plan with the members and messages the app knows", () => {
  expect(
    spacePlanRow({
      status: "active",
      subscription: null,
      reading: false,
      plan: null,
      members: 4,
      messages: { used: 0, quota: 50_000 },
    }),
  ).toEqual({
    title: "Plan",
    subtitle: "4 members\n0 of 50K messages this month",
    icon: "space",
  });
  // While nothing is read yet the row is the plan's name alone.
  expect(
    spacePlanRow({
      status: "provisioning",
      subscription: null,
      reading: true,
      plan: null,
      members: null,
      messages: null,
    }).subtitle,
  ).toBe("Getting ready: AI is not available yet.\n\u00A0\n\u00A0");
});

test("the row holds a line for each figure not known yet, so it has its final height at the first frame and the figures take their lines in place (C146)", () => {
  const unknown = spacePlanRow({
    status: "active",
    subscription: null,
    reading: true,
    plan: "company",
    members: null,
    messages: null,
  });
  expect(unknown.title).toBe("Company plan");
  // Three lines, seats, messages and the renewal's, each held by a no-break space.
  expect(unknown.subtitle).toBe("\u00A0\n\u00A0\n\u00A0");
  const known = spacePlanRow({
    status: "active",
    subscription: null,
    reading: false,
    plan: "company",
    members: 1,
    messages: { used: 23, quota: 5_000_000 },
  });
  // The same number of lines once the figures are in, and the large quota is short enough for one line.
  expect(known.subtitle.split("\n")).toHaveLength(3);
  expect(known.subtitle).toBe(
    "1 of 100 seats used\n23 of 5M messages this month\nPilot access, no renewal",
  );
});

test("an invite waiting for this person names the Space and who invited them, and each refusal says what to do", () => {
  expect(
    invitationQuestion({ spaceName: "Falcon team", invitedBy: "Aisha" }),
  ).toEqual({
    title: "Join “Falcon team”?",
    message:
      "Aisha invited you to share memories in this Space. Members see memories from its shared chats, never the messages.",
  });
  expect(
    invitationQuestion({ spaceName: "Family", invitedBy: null }).message,
  ).toMatch(/^Someone invited you/u);
  for (const kind of ["joined", "existing", "declined"] as const)
    expect(joinAnswerText(kind)).toBe("");
  expect(joinAnswerText("seat_limit")).toContain("This Space is full");
  expect(joinAnswerText("invalid_invitation")).toContain("no longer open");
  expect(joinAnswerText("capacity_exhausted")).toContain("busy");
});
