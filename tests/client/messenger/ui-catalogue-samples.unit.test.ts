import { expect, test } from "bun:test";
import {
  formatClock,
  formatDay,
  formatRelativeDay,
} from "../../../packages/client/messenger/src/lib/format";
import {
  sampleClock,
  sampleDay,
  sampleRelativeDay,
  sampleWhen,
} from "../../../packages/client/messenger/src/ui/catalogue/sampleTime";
import { draw, env, loadSource, text, useThemeKind } from "./ui.support";

// The kit's sample times and days are written by the formatters the screens
// use, so a kit page reads the way the app does: one time format and one date
// format per phone (AD0-88). These tests pin that rule, not any one string.

const ZONE = { timeZone: "UTC" } as const;
const NOW = Date.UTC(2026, 9, 27, 10, 0);
const CONTEXT = { now: NOW, timeZone: "UTC" } as const;

test("a sample time of day is the screens' clock, and a sample day the screens' day", () => {
  expect(sampleClock(9, 41)).toBe(
    formatClock(Date.UTC(2026, 9, 27, 9, 41), ZONE),
  );
  expect(sampleDay(15)).toBe(formatDay(Date.UTC(2026, 9, 12, 12, 0), CONTEXT));
  expect(sampleRelativeDay(0)).toBe("Today");
  expect(sampleRelativeDay(1)).toBe(
    formatRelativeDay(Date.UTC(2026, 9, 26, 12, 0), CONTEXT),
  );
});

test("a list's time is the clock for today and the day for any other, as a chat row says it", () => {
  expect(sampleWhen(0, 9, 41)).toBe(sampleClock(9, 41));
  expect(sampleWhen(1, 18, 20)).toBe(sampleDay(1));
  expect(sampleWhen(10, 16, 5)).toBe(sampleDay(10));
  // A sample is never worded as a weekday or "Yesterday", which no list draws.
  for (const days of [1, 2, 7, 10])
    expect(sampleWhen(days, 12, 0)).not.toMatch(/Yesterday|Mon|Tue|Wed|Thu/);
});

test("the chat row page shows the formatter's times: today's clock and a day, never a literal", async () => {
  const page = (await loadSource(
    "ui/catalogue/domain/pages.tsx",
    "ChatRowPage",
  )) as never;
  for (const kind of ["ios", "android"] as const) {
    useThemeKind(kind);
    env.system.os = kind;
    env.native.params = {};
    const shown = text(draw(page, {}));
    expect(shown).toContain(sampleWhen(0, 9, 41));
    expect(shown).toContain(sampleWhen(10, 16, 5));
    expect(shown).not.toContain("Yesterday");
  }
});
