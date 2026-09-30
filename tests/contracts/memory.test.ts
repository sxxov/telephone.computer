import { expect, test } from "bun:test";

import {
  CalendarCandidate,
  CalendarDate,
  CALENDAR_TIME_ZONE_PATTERN,
  CanonicalUtcInstant,
  MAX_CALENDAR_CANDIDATES,
  MAX_MEMORY_CANDIDATE_BYTES,
  MAX_MEMORY_CONTENT_BYTES,
  MemoryExtractionCandidate,
} from "../../packages/contracts/src/memory";

const candidate = {
  content: "The appointment is on 2026-10-03.",
  sourceRefIds: ["source-ref-1"],
  supersedesIds: [],
  calendar: [],
};

function timedCandidate(timeZone: string) {
  return {
    ...candidate,
    sourceRefIds: ["source-ref-1", "source-ref-zone"],
    calendar: [
      {
        kind: "instant",
        previousEntryId: null,
        fromAt: "2026-10-03T08:30:00.000Z",
        toAt: "2026-10-03T08:30:00.000Z",
        timeZone,
        timeZoneSourceRefId: "source-ref-zone",
      },
    ],
  };
}

test("calendar dates and canonical UTC instants enforce their wire formats", () => {
  expect(CalendarDate.allows("2024-02-29")).toBe(true);
  expect(CalendarDate.allows("2000-02-29")).toBe(true);
  expect(CalendarDate.allows("1900-02-29")).toBe(false);
  expect(CalendarDate.allows("2026-02-29")).toBe(false);
  expect(CalendarDate.allows("0000-01-01")).toBe(false);
  expect(CalendarDate.allows("2026-2-03")).toBe(false);

  expect(CanonicalUtcInstant.allows("2026-10-03T08:30:00.123Z")).toBe(true);
  expect(CanonicalUtcInstant.allows("2026-10-03T08:30:00Z")).toBe(false);
  expect(CanonicalUtcInstant.allows("2026-10-03T08:30:00.12Z")).toBe(false);
  expect(CanonicalUtcInstant.allows("2026-02-29T08:30:00.000Z")).toBe(false);
  expect(CanonicalUtcInstant.allows("2026-10-03T24:00:00.000Z")).toBe(false);
  expect(CanonicalUtcInstant.allows("2026-10-03T08:30:60.000Z")).toBe(false);
});

test("calendar candidates enforce each temporal variant and reject hybrids", () => {
  const date = {
    kind: "date",
    previousEntryId: null,
    fromDate: "2026-10-03",
    toDate: "2026-10-04",
  };
  expect(CalendarCandidate.allows(date)).toBe(true);
  expect(CalendarCandidate.allows({ ...date, toDate: date.fromDate })).toBe(
    false,
  );
  expect(CalendarCandidate.allows({ ...date, fromDate: "2026-02-29" })).toBe(
    false,
  );
  expect(
    CalendarCandidate.allows({ ...date, fromAt: "2026-10-03T00:00:00.000Z" }),
  ).toBe(false);

  const instant = {
    kind: "instant",
    previousEntryId: "calendar-previous",
    fromAt: "2026-10-03T08:30:00.000Z",
    toAt: "2026-10-03T08:30:00.000Z",
    timeZone: "Asia/Kuala_Lumpur",
    timeZoneSourceRefId: "source-ref-zone",
  };
  expect(CalendarCandidate.allows(instant)).toBe(true);
  expect(
    CalendarCandidate.allows({ ...instant, toAt: "2026-10-03T09:30:00.000Z" }),
  ).toBe(false);
  expect(CalendarCandidate.allows({ ...instant, timeZone: "+05:30" })).toBe(
    true,
  );
  expect(CalendarCandidate.allows({ ...instant, timeZone: "UTC" })).toBe(true);
  expect(CalendarCandidate.allows({ ...instant, timeZone: "Etc/UTC" })).toBe(
    true,
  );
  expect(CalendarCandidate.allows({ ...instant, timeZone: "US/Eastern" })).toBe(
    true,
  );
  expect(CalendarCandidate.allows({ ...instant, timeZone: "-00:00" })).toBe(
    false,
  );
  expect(CalendarCandidate.allows({ ...instant, timeZone: "+14:01" })).toBe(
    false,
  );
  expect(CalendarCandidate.allows({ ...instant, timeZone: "CST" })).toBe(false);
  expect(CalendarCandidate.allows({ ...instant, timeZone: "EST" })).toBe(false);
  expect(CalendarCandidate.allows({ ...instant, timeZone: "MYT" })).toBe(false);
  expect(CalendarCandidate.allows({ ...instant, timeZone: "not/a-zone" })).toBe(
    false,
  );
  expect(
    CalendarCandidate.allows({ ...instant, timeZone: "x".repeat(101) }),
  ).toBe(false);
  expect(
    CalendarCandidate.allows({ ...instant, timeZoneSourceRefId: "" }),
  ).toBe(false);

  expect(
    CalendarCandidate.allows({
      ...instant,
      kind: "range",
      toAt: "2026-10-03T09:30:00.000Z",
    }),
  ).toBe(true);
  expect(
    CalendarCandidate.allows({
      ...instant,
      kind: "range",
      toAt: instant.fromAt,
    }),
  ).toBe(false);
  expect(
    CalendarCandidate.allows({
      ...instant,
      kind: "range",
      toAt: "2026-10-03T08:00:00.000Z",
    }),
  ).toBe(false);

  expect(
    CalendarCandidate.allows({
      kind: "cancel",
      previousEntryId: "calendar-previous",
    }),
  ).toBe(true);
  expect(
    CalendarCandidate.allows({ kind: "cancel", previousEntryId: null }),
  ).toBe(false);
  expect(
    CalendarCandidate.allows({
      kind: "cancel",
      previousEntryId: "calendar-previous",
      fromDate: null,
    }),
  ).toBe(false);
});

test("memory extraction candidates enforce bounds, uniqueness, and timezone citations", () => {
  expect(MemoryExtractionCandidate.allows(candidate)).toBe(true);
  expect(MemoryExtractionCandidate.allows({ ...candidate, extra: true })).toBe(
    false,
  );
  expect(
    MemoryExtractionCandidate.allows({ ...candidate, content: " \n\t" }),
  ).toBe(false);
  expect(
    MemoryExtractionCandidate.allows({
      ...candidate,
      content: "😀".repeat(MAX_MEMORY_CONTENT_BYTES / 4),
    }),
  ).toBe(true);
  expect(
    MemoryExtractionCandidate.allows({
      ...candidate,
      content: "😀".repeat(MAX_MEMORY_CONTENT_BYTES / 4 + 1),
    }),
  ).toBe(false);
  expect(
    MemoryExtractionCandidate.allows({
      ...candidate,
      content: "a".repeat(MAX_MEMORY_CONTENT_BYTES + 1),
    }),
  ).toBe(false);
  expect(
    MemoryExtractionCandidate.allows({ ...candidate, sourceRefIds: [] }),
  ).toBe(false);
  expect(
    MemoryExtractionCandidate.allows({
      ...candidate,
      sourceRefIds: ["same", "same"],
    }),
  ).toBe(false);
  expect(
    MemoryExtractionCandidate.allows({
      ...candidate,
      sourceRefIds: Array(101).fill("source"),
    }),
  ).toBe(false);
  expect(
    MemoryExtractionCandidate.allows({
      ...candidate,
      supersedesIds: ["same", "same"],
    }),
  ).toBe(false);
  expect(
    MemoryExtractionCandidate.allows({
      ...candidate,
      supersedesIds: Array(101).fill("memory"),
    }),
  ).toBe(false);
  expect(
    MemoryExtractionCandidate.allows({
      ...candidate,
      calendar: Array(MAX_CALENDAR_CANDIDATES + 1).fill({
        kind: "cancel",
        previousEntryId: "entry",
      }),
    }),
  ).toBe(false);

  const timed = {
    kind: "instant",
    previousEntryId: null,
    fromAt: "2026-10-03T08:30:00.000Z",
    toAt: "2026-10-03T08:30:00.000Z",
    timeZone: "UTC",
    timeZoneSourceRefId: "source-ref-zone",
  };
  expect(
    MemoryExtractionCandidate.allows({
      ...candidate,
      sourceRefIds: ["source-ref-1", "source-ref-zone"],
      calendar: [timed],
    }),
  ).toBe(true);
  expect(
    MemoryExtractionCandidate.allows({
      ...candidate,
      calendar: [timed],
      sourceRefIds: ["source-ref-1"],
    }),
  ).toBe(false);
  expect(
    MemoryExtractionCandidate.allows({
      ...candidate,
      sourceRefIds: ["source-ref-1", "source-ref-zone"],
      calendar: [
        timed,
        {
          ...timed,
          kind: "range",
          previousEntryId: "calendar-previous",
          toAt: "2026-10-03T09:30:00.000Z",
        },
      ],
    }),
  ).toBe(true);
  expect(
    MemoryExtractionCandidate.allows({
      ...candidate,
      calendar: [timed, { ...timed, previousEntryId: "calendar-previous" }],
    }),
  ).toBe(false);

  const sourceRefs: string[] = [];
  const superseded: string[] = [];
  const calendar: { kind: string; previousEntryId: string }[] = [];
  for (let index = 0; index < 100; index++) {
    sourceRefs.push(`source-${index}`);
    superseded.push(`memory-${index}`);
  }
  for (let index = 0; index < MAX_CALENDAR_CANDIDATES; index++) {
    calendar.push({ kind: "cancel", previousEntryId: `entry-${index}` });
  }
  expect(
    MemoryExtractionCandidate.allows({
      ...candidate,
      sourceRefIds: sourceRefs,
      supersedesIds: superseded,
      calendar,
    }),
  ).toBe(true);
  expect(
    MemoryExtractionCandidate.allows({
      ...candidate,
      sourceRefIds: ["😀".repeat(128)],
    }),
  ).toBe(true);
  expect(
    MemoryExtractionCandidate.allows({
      ...candidate,
      sourceRefIds: ["😀".repeat(128) + "x"],
    }),
  ).toBe(false);
});

test("candidate UTF-8 serialization stays within its cap after bounded field validation", () => {
  expect(MAX_MEMORY_CANDIDATE_BYTES).toBe(65_536);
  const largeIds: string[] = [];
  for (let index = 0; index < 100; index++) {
    const prefix = `i${String(index).padStart(2, "0")}`;
    largeIds.push(prefix + "😀".repeat(126) + "x");
  }
  expect(largeIds.every((id) => id.length === 256)).toBe(true);
  expect(
    MemoryExtractionCandidate.allows({
      ...candidate,
      sourceRefIds: largeIds,
      supersedesIds: largeIds.map((id) => `m${id.slice(1)}`),
    }),
  ).toBe(false);
});

test("timezone contract accepts canonical UTC offsets and supported IANA names", () => {
  const accepted = [
    "UTC",
    "+00:00",
    "-00:01",
    "+14:00",
    "-14:00",
    "+08:00",
    "-08:00",
    "Asia/Kuala_Lumpur",
    "America/New_York",
    "Etc/UTC",
    "US/Eastern",
  ];
  for (const timeZone of accepted) {
    expect(MemoryExtractionCandidate.allows(timedCandidate(timeZone))).toBe(
      true,
    );
  }

  for (const timeZone of Intl.supportedValuesOf("timeZone")) {
    expect(MemoryExtractionCandidate.allows(timedCandidate(timeZone))).toBe(
      true,
    );
  }
});

test("timezone output rejects prefixed, out-of-range, and noncanonical offsets", () => {
  const rejected = [
    "UTC+08:00",
    "UTC-08:00",
    "-00:00",
    "+14:30",
    "-14:01",
    "+15:00",
    "-15:00",
    "+8:00",
    "-8:00",
    "+08:0",
    "-00:0",
    "+0800",
    "-0800",
    "+08",
    "-08",
    "+08:60",
    "-08:60",
    "+00:00 ",
    "+00:00\n",
    "No/Such_Zone",
    "+Bogus/Zone",
    "-Bogus/Zone",
  ];
  for (const timeZone of rejected) {
    expect(MemoryExtractionCandidate.allows(timedCandidate(timeZone))).toBe(
      false,
    );
  }
});

test("shared timezone pattern is lexical and runtime still rejects unknown zones", () => {
  const pattern = new RegExp(CALENDAR_TIME_ZONE_PATTERN);
  expect(pattern.test("UTC")).toBe(true);
  expect(pattern.test("+08:00")).toBe(true);
  expect(pattern.test("+08:00 ")).toBe(false);
  expect(pattern.test("+08:00\n")).toBe(false);
  expect(pattern.test("Not/ARealTimezone")).toBe(true);
  expect(pattern.test("+Bogus/Zone")).toBe(true);
  expect(pattern.test("-Bogus/Zone")).toBe(true);
  expect(
    MemoryExtractionCandidate.allows(timedCandidate("Not/ARealTimezone")),
  ).toBe(false);
});
