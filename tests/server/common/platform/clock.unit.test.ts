import { expect, spyOn, test } from "bun:test";
import { systemClock, type Clock } from "@server/common/platform/clock";
import { createManualClock } from "../../../support/clock";

test("systemClock reads the current epoch millisecond clock on each call", () => {
  const now = spyOn(Date, "now").mockReturnValue(1000);
  try {
    expect(systemClock.now()).toBe(1000);
    now.mockReturnValue(2000);
    expect(systemClock.now()).toBe(2000);
  } finally {
    now.mockRestore();
  }
});

test("manual clock satisfies Clock and advances without elapsed real time", () => {
  const manual = createManualClock(1000);
  const clock: Clock = manual;
  expect(clock.now()).toBe(1000);
  manual.advance(25);
  expect(clock.now()).toBe(1025);
  manual.set(10);
  expect(clock.now()).toBe(10);
  expect(createManualClock().now()).toBe(0);
});

test("manual clock rejects invalid adjustments without changing its time", () => {
  const clock = createManualClock(10);
  for (const value of [NaN, Infinity, -Infinity]) {
    expect(() => createManualClock(value)).toThrow(RangeError);
    expect(() => clock.set(value)).toThrow(RangeError);
    expect(() => clock.advance(value)).toThrow(RangeError);
  }
  expect(() => clock.advance(-1)).toThrow(RangeError);
  expect(clock.now()).toBe(10);
});
