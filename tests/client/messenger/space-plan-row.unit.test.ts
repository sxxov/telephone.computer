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
        members: 3,
        messages: { used: 12_000, quota: 1_000_000 },
      },
      "UTC",
    ),
  ).toEqual({
    title: "Team plan",
    subtitle:
      "3 of 10 seats used\n12,000 of 1,000,000 messages used this month\nRenews Nov 3",
    icon: "people",
  });
});

test("a downgrade waiting for the renewal, a payment the store retries, and an ended plan each say so", () => {
  const facts = {
    status: "active" as const,
    members: 1,
    messages: null,
  };
  expect(
    spacePlanRow(
      { ...facts, subscription: { ...subscription, pendingPlan: "personal" } },
      "UTC",
    ).subtitle,
  ).toBe("1 of 10 seats used\nChanges to Personal on Nov 3");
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
    "Paused: AI and sharing are off until the Space is paid again.\n1 of 10 seats used\nEnded Nov 3",
  );
});

test("a Space an operator funds has no store plan here: the row says Plan with the members and messages the app knows", () => {
  expect(
    spacePlanRow({
      status: "active",
      subscription: null,
      members: 4,
      messages: { used: 0, quota: 50_000 },
    }),
  ).toEqual({
    title: "Plan",
    subtitle: "4 members\n0 of 50,000 messages used this month",
    icon: "space",
  });
  // While nothing is read yet the row is the plan's name alone.
  expect(
    spacePlanRow({
      status: "provisioning",
      subscription: null,
      members: null,
      messages: null,
    }).subtitle,
  ).toBe("Getting ready: AI is not available yet.");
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
