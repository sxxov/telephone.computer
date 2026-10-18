import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PAIRING_GUIDE_STEPS } from "@common/contracts/native/pairing";
import {
  closedGuide,
  guideStatus,
  reduceGuide,
  type GuideEvent,
  type GuideState,
} from "../../../packages/client/messenger/src/features/connections/whatsapp-guide";

// The guide window's slideshow as the pairing page sees it (DR-04): the six
// steps, and the page's copy of the rules the Kotlin window holds.

const android = join(
  fileURLToPath(
    new URL("../../../packages/client/messenger/", import.meta.url),
  ),
  "modules/connector-runtime/android/src/main",
);

function run(...events: readonly GuideEvent[]): GuideState {
  return events.reduce<GuideState>(reduceGuide, { ...closedGuide });
}

const window = (step: number, open = true): GuideEvent => ({
  type: "changed",
  change: { step, open, result: null },
});
const answered = (
  presentation: "picture_in_picture" | "live_activity",
): GuideEvent => ({ type: "answered", presentation });

/** The words of each step, as the page says them: through the status the window's step gives. */
const titles = [1, 2, 3, 4, 5, 6].map((step) =>
  guideStatus({ open: true, step }).replace(/^Step \d of \d: /, ""),
);

test("there are six steps, in the order the owner gave them, ending with the code", () => {
  expect(titles).toEqual([
    "Open WhatsApp",
    "Tap your profile icon",
    "Tap Linked devices",
    "Tap Link a device",
    "Tap Link with phone number instead",
    "Type this code",
  ]);
  // The seventh step does not exist, and the count the page says is the contract's.
  expect(guideStatus({ open: true, step: PAIRING_GUIDE_STEPS + 1 })).toBe("");
  for (const step of [1, PAIRING_GUIDE_STEPS])
    expect(guideStatus({ open: true, step })).toContain(
      `of ${String(PAIRING_GUIDE_STEPS)}:`,
    );
});

test("the window says the same six steps in the same words, in the same order, over the same count", async () => {
  const strings = await readFile(
    join(android, "res/values/pairing_strings.xml"),
    "utf8",
  );
  const said = [1, 2, 3, 4, 5, 6].map(
    (step) =>
      new RegExp(
        `<string name="pairing_step_${String(step)}">([^<]+)</string>`,
      ).exec(strings)?.[1],
  );
  expect(said).toEqual(titles);
  const activity = await readFile(
    join(
      android,
      "java/computer/telephone/connectors/pairing/PairingCodeActivity.kt",
    ),
    "utf8",
  );
  const listed = [...activity.matchAll(/R\.string\.pairing_step_(\d)/g)].map(
    (match) => Number(match[1]),
  );
  expect(listed).toEqual([1, 2, 3, 4, 5, 6]);
  const guide = await readFile(
    join(android, "java/computer/telephone/connectors/pairing/PairingGuide.kt"),
    "utf8",
  );
  expect(guide).toContain(`const val STEPS = ${String(PAIRING_GUIDE_STEPS)}`);
});

test("the guide starts closed at the first step, and is up once the platform says the window is", () => {
  expect(closedGuide).toEqual({ open: false, step: 1 });
  expect(run(answered("picture_in_picture"))).toEqual({ open: true, step: 1 });
  // iOS has a Live Activity and no window: nothing to point to.
  expect(run(answered("live_activity"))).toEqual({ open: false, step: 1 });
  for (const presentation of ["notification", "none"] as const)
    expect(run({ type: "answered", presentation }).open).toBe(false);
});

test("opening WhatsApp moves the window on from the first step only", () => {
  const up = run(answered("picture_in_picture"));
  expect(reduceGuide(up, { type: "opened" })).toEqual({ open: true, step: 2 });
  // Already on a later step: the person is further on than opening WhatsApp.
  for (const step of [2, 3, 6])
    expect(reduceGuide({ open: true, step }, { type: "opened" }).step).toBe(
      step,
    );
  // Without a window there is no step to move.
  expect(reduceGuide(closedGuide, { type: "opened" })).toEqual(closedGuide);
});

test("the window's own report wins: Back and Next in it, and its closing", () => {
  const up = run(answered("picture_in_picture"), { type: "opened" });
  expect(up.step).toBe(2);
  expect(reduceGuide(up, window(3))).toEqual({ open: true, step: 3 });
  expect(reduceGuide(up, window(1))).toEqual({ open: true, step: 1 });
  // Closed by the person: the step is kept for when it opens again, and the page stops pointing.
  expect(reduceGuide({ open: true, step: 4 }, window(4, false))).toEqual({
    open: false,
    step: 4,
  });
});

test("the page says which step the window is at", () => {
  expect(guideStatus({ open: true, step: 1 })).toBe(
    "Step 1 of 6: Open WhatsApp",
  );
  expect(guideStatus({ open: true, step: 3 })).toBe(
    "Step 3 of 6: Tap Linked devices",
  );
  expect(guideStatus({ open: true, step: 6 })).toBe(
    "Step 6 of 6: Type this code",
  );
  expect(guideStatus({ open: true, step: 7 })).toBe("");
});
