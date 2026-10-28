import { expect, test } from "bun:test";
import {
  formatClock,
  formatDay,
  formatDayTime,
  formatMonthDay,
  formatRelativeDay,
  formatTimeOrDay,
} from "../../../packages/client/messenger/src/lib/format";

// The phone's own calendar, language and clock (`Intl`), with the year only when it is not this year.
// The tests name the locale and zone the phone would give.
const now = Date.parse("2026-10-17T12:00:00Z");
const UTC = { now, locale: "en-GB", timeZone: "UTC" } as const;
const KUALA_LUMPUR = {
  now,
  locale: "en-GB",
  timeZone: "Asia/Kuala_Lumpur",
} as const;
const LOS_ANGELES = {
  now,
  locale: "en-GB",
  timeZone: "America/Los_Angeles",
} as const;

test("a day is the phone's calendar day: the same instant is the next day in Kuala Lumpur and the same day in Los Angeles", () => {
  // 16:30 UTC is 00:30 the next morning in Kuala Lumpur (UTC+8) and 09:30 in Los Angeles (UTC-7).
  const sent = "2026-10-12T16:30:00Z";
  expect(formatDay(sent, UTC)).toBe("12 Oct");
  expect(formatDay(sent, KUALA_LUMPUR)).toBe("13 Oct");
  expect(formatDay(sent, LOS_ANGELES)).toBe("12 Oct");
  expect(formatDayTime(sent, UTC)).toBe("12 Oct, 16:30");
  expect(formatDayTime(sent, KUALA_LUMPUR)).toBe("13 Oct, 00:30");
  expect(formatDayTime(sent, LOS_ANGELES)).toBe("12 Oct, 09:30");
  // A time is a number of milliseconds too.
  expect(formatDay(Date.parse(sent), KUALA_LUMPUR)).toBe("13 Oct");
});

test("the year shows when it is not this year, read on the same calendar as the day", () => {
  expect(formatDay("2025-03-08T09:03:00Z", UTC)).toBe("8 Mar 2025");
  // New Year's Eve in UTC is already next year in Kuala Lumpur, which is not the year of the day it is "now".
  const eve = Date.parse("2026-12-31T12:00:00Z");
  expect(formatDay("2026-12-31T20:00:00Z", { ...UTC, now: eve })).toBe(
    "31 Dec",
  );
  expect(formatDay("2026-12-31T20:00:00Z", { ...KUALA_LUMPUR, now: eve })).toBe(
    "1 Jan 2027",
  );
});

test("a time that cannot be read is empty, never Invalid Date", () => {
  expect(formatDay("not a time", UTC)).toBe("");
  expect(formatDayTime("not a time", UTC)).toBe("");
  expect(formatMonthDay("not a time")).toBe("");
  expect(formatClock("not a time")).toBe("");
  expect(formatRelativeDay("not a time", UTC)).toBe("");
  expect(formatTimeOrDay("not a time", UTC)).toBe("");
});

test("a month and day never carries a year", () => {
  const renews = "2027-11-03T09:00:00Z";
  expect(formatMonthDay(renews, { locale: "en-US", timeZone: "UTC" })).toBe(
    "Nov 3",
  );
  expect(formatMonthDay(renews, { locale: "en-GB", timeZone: "UTC" })).toBe(
    "3 Nov",
  );
  // The day is the one in the zone the caller names.
  expect(
    formatMonthDay("2026-10-24T20:00:00Z", {
      locale: "en-US",
      timeZone: "Pacific/Kiritimati",
    }),
  ).toBe("Oct 25");
});

test("a clock is the time of day in the zone and in the phone's region's style", () => {
  const at = "2026-10-12T16:30:00Z";
  expect(formatClock(at, { locale: "en-GB", timeZone: "UTC" })).toBe("16:30");
  expect(
    formatClock(at, { locale: "en-GB", timeZone: "Asia/Kuala_Lumpur" }),
  ).toBe("00:30");
  expect(
    formatClock(at, { locale: "en-US", timeZone: "America/Los_Angeles" }),
  ).toMatch(/^9:30\s?AM$/u);
});

test("Today and Yesterday are calendar days in the phone's zone, not 24 hours", () => {
  // 12:00 UTC on the 17th is 20:00 that day in Kuala Lumpur.
  expect(formatRelativeDay("2026-10-17T00:30:00Z", UTC)).toBe("Today");
  expect(formatRelativeDay("2026-10-16T23:59:00Z", UTC)).toBe("Yesterday");
  expect(formatRelativeDay("2026-10-15T23:59:00Z", UTC)).toBe("15 Oct");
  // 17:00 UTC on the 16th is 01:00 on the 17th in Kuala Lumpur: today there, yesterday in UTC.
  expect(formatRelativeDay("2026-10-16T17:00:00Z", KUALA_LUMPUR)).toBe("Today");
  expect(formatRelativeDay("2026-10-16T17:00:00Z", UTC)).toBe("Yesterday");
  expect(formatRelativeDay("2025-01-02T09:00:00Z", UTC)).toBe("2 Jan 2025");
});

test("a row says the time for today and the day for any other", () => {
  expect(formatTimeOrDay("2026-10-17T09:05:00Z", UTC)).toBe("09:05");
  expect(formatTimeOrDay("2026-10-16T09:05:00Z", UTC)).toBe("16 Oct");
  expect(formatTimeOrDay("2025-01-02T09:05:00Z", UTC)).toBe("2 Jan 2025");
});

test("with no locale or zone named, a date is written in the phone's own, in the zone it is in now", () => {
  const phone = new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
  });
  const sent = "2026-10-12T09:03:00";
  expect(formatDay(sent, { now })).toBe(phone.format(new Date(sent)));
  expect(formatMonthDay(sent)).toBe(phone.format(new Date(sent)));
});

test("a change of the phone's time zone is followed, not remembered from the first call", () => {
  const sent = "2026-10-12T16:30:00Z";
  const inZone = (zone: string) => {
    const previous = process.env.TZ;
    process.env.TZ = zone;
    try {
      return formatDay(sent, { now, locale: "en-GB" });
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  };
  expect(inZone("America/Los_Angeles")).toBe("12 Oct");
  expect(inZone("Asia/Kuala_Lumpur")).toBe("13 Oct");
  expect(inZone("America/Los_Angeles")).toBe("12 Oct");
});

test("the phone's zone is asked for once for the rows of a list, not once per row (a formatter costs about 5 ms on a phone)", () => {
  const real = Intl.DateTimeFormat;
  let built = 0;
  const counting = new Proxy(real, {
    construct(target, args) {
      built += 1;
      return Reflect.construct(target, args);
    },
  });
  Intl.DateTimeFormat = counting;
  try {
    formatClock("2026-10-12T09:03:00Z"); // warms the formatters and the zone
    const before = built;
    for (let i = 0; i < 20; i += 1) {
      formatClock(`2026-10-12T09:0${i % 10}:00Z`);
      formatTimeOrDay("2026-10-11T09:05:00Z", { now });
    }
    expect(built - before).toBeLessThanOrEqual(1);
  } finally {
    Intl.DateTimeFormat = real;
  }
});
