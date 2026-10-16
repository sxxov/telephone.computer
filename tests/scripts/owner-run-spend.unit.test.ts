import { expect, test } from "bun:test";
import {
  costLine,
  spendLimits,
  spendStep,
  type SpendState,
} from "../../scripts/owner-run/spend";

type SpendLimits = { warnMicros: number; stopMicros: number };
const OWNER_CAP: SpendLimits = {
  warnMicros: 8_000_000,
  stopMicros: 10_000_000,
};

function limits(warn: string, stop: string): SpendLimits {
  const parsed = spendLimits(warn, stop);
  if (parsed.kind !== "ok") throw new Error(parsed.message);
  return parsed.limits;
}

test("the levels are whole micro-dollars, the unit of the usage ledger", () => {
  expect(limits("8", "10")).toEqual(OWNER_CAP);
  expect(limits("0.5", "1.234567")).toEqual({
    warnMicros: 500_000,
    stopMicros: 1_234_567,
  });
});

test.each([
  ["", "10"],
  ["8", "ten"],
  ["-1", "10"],
  ["0", "10"],
  ["8", "1e1"],
  ["8.1234567", "10"],
  ["10", "10"],
  ["11", "10"],
])("levels %p and %p are refused", (warn: string, stop: string) => {
  expect(spendLimits(warn, stop).kind).toBe("invalid");
});

/** Runs the polls the guard makes: each reading in turn, from the state the previous poll left. */
function poll(readings: readonly number[], levels: SpendLimits = OWNER_CAP) {
  let state: SpendState = "ok";
  return readings.map((spent) => {
    const step = spendStep(spent, state, levels);
    state = step.state;
    return { spent, ...step };
  });
}

test("nothing happens below the warning level", () => {
  for (const step of poll([0, 1, 7_999_999]))
    expect(step).toMatchObject({ state: "ok", warn: false, stop: false });
});

test("the warning level warns once, and the cap stops once", () => {
  const steps = poll([7_999_999, 8_000_000, 9_500_000, 10_000_000, 12_000_000]);
  expect(steps.map((step) => [step.state, step.warn, step.stop])).toEqual([
    ["ok", false, false],
    ["warned", true, false],
    ["warned", false, false],
    ["stopped", false, true],
    ["stopped", false, false],
  ]);
});

test("a jump over both levels stops without waiting for a warning", () => {
  const steps = poll([3_000_000, 10_400_000]);
  expect(steps[1]).toMatchObject({ state: "stopped", warn: false, stop: true });
});

test("a stopped guard stays stopped when a reading falls", () => {
  const steps = poll([10_000_000, 2_000_000]);
  expect(steps[1]).toMatchObject({ state: "stopped", stop: false });
});

test("a guard with other levels acts on those levels", () => {
  const steps = poll([400_000, 600_000, 1_000_000], limits("0.5", "1"));
  expect(steps.map((step) => step.state)).toEqual(["ok", "warned", "stopped"]);
});

test("a cost line names the cost, both levels and the state, with no other field", () => {
  const line = JSON.parse(
    costLine(
      new Date("2026-10-17T05:00:00.000Z"),
      8_123_456,
      "warned",
      OWNER_CAP,
    ),
  );
  expect(line).toEqual({
    event: "spend.cost",
    at: "2026-10-17T05:00:00.000Z",
    spentUsd: "8.1235",
    warnUsd: "8.0000",
    stopUsd: "10.0000",
    state: "warned",
  });
});
