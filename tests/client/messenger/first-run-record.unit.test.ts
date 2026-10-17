import { expect, test } from "bun:test";
import { AUTH_NAME_MAX_LENGTH } from "@common/contracts/limits";
import {
  finishedRecord,
  joinSteps,
  parseSteps,
  stepOfSegments,
  visited,
} from "../../../packages/client/messenger/src/features/auth/first-run-record";

// The first run's record (C131): the step the person is on, the steps behind
// it and the name draft, as pure rules over a record.

test("reaching a step makes it current and every step before it done, and a step reached twice changes nothing", () => {
  const first = visited(null, "owner-a", "how-it-works", "");
  expect(first).toEqual({
    owner: "owner-a",
    currentStep: "how-it-works",
    doneSteps: [],
    nameDraft: "",
    finished: false,
  });
  const linking = visited(first, "owner-a", "link-apps", "Aisha");
  expect(linking.currentStep).toBe("link-apps");
  expect(linking.doneSteps).toEqual(["how-it-works", "about-you"]);
  // The name is dropped once the person is past About You: it was saved to continue.
  expect(linking.nameDraft).toBe("");
  expect(visited(linking, "owner-a", "link-apps", "")).toBe(linking);
});

test("the steps done only grow: going back keeps them, and a skipped-ahead resume still lists the steps before it", () => {
  const importing = visited(null, "owner-a", "importing", "");
  expect(importing.doneSteps).toEqual([
    "how-it-works",
    "about-you",
    "link-apps",
  ]);
  const back = visited(importing, "owner-a", "about-you", "Aisha");
  expect(back.currentStep).toBe("about-you");
  expect(back.doneSteps).toEqual(["how-it-works", "about-you", "link-apps"]);
  expect(back.nameDraft).toBe("Aisha");
});

test("the name draft is kept up to About You and cut to the longest name", () => {
  const long = "x".repeat(AUTH_NAME_MAX_LENGTH + 10);
  expect(visited(null, "owner-a", "about-you", long).nameDraft).toHaveLength(
    AUTH_NAME_MAX_LENGTH,
  );
  expect(visited(null, "owner-a", "notifications", "Aisha").nameDraft).toBe("");
});

test("another account's record, or an ended first run, starts over", () => {
  const other = visited(null, "owner-a", "first-space", "");
  const mine = visited(other, "owner-b", "how-it-works", "");
  expect(mine).toMatchObject({ owner: "owner-b", doneSteps: [] });
  const ended = finishedRecord(other, "owner-a");
  expect(visited(ended, "owner-a", "how-it-works", "").doneSteps).toEqual([]);
  expect(visited(ended, "owner-a", "how-it-works", "").finished).toBe(false);
});

test("finishing records every step done, and a repeat changes nothing", () => {
  const ended = finishedRecord(null, "owner-a");
  expect(ended).toEqual({
    owner: "owner-a",
    currentStep: "done",
    doneSteps: [
      "how-it-works",
      "about-you",
      "link-apps",
      "importing",
      "notifications",
      "first-space",
    ],
    nameDraft: "",
    finished: true,
  });
  expect(finishedRecord(ended, "owner-a")).toBe(ended);
});

test("an onboarding route belongs to a step; linking an app is a branch off Link Your Chat Apps", () => {
  expect(stepOfSegments(["onboarding", "about-you"])).toBe("about-you");
  expect(stepOfSegments(["onboarding", "first-space"])).toBe("first-space");
  for (const page of ["whatsapp", "instagram", "messenger"])
    expect(stepOfSegments(["onboarding", page])).toBe("link-apps");
  // The welcome is before sign-in; other screens are not the first run.
  expect(stepOfSegments(["onboarding"])).toBeNull();
  expect(stepOfSegments(["chats", "about-you"])).toBeNull();
  expect(stepOfSegments([])).toBeNull();
  expect(stepOfSegments(["onboarding", "something-new"])).toBeNull();
});

test("steps stored as text skip a step this app does not know", () => {
  expect(parseSteps("how-it-works,future-step,about-you")).toEqual([
    "how-it-works",
    "about-you",
  ]);
  expect(parseSteps("")).toEqual([]);
  expect(joinSteps(["how-it-works", "about-you"])).toBe(
    "how-it-works,about-you",
  );
});
