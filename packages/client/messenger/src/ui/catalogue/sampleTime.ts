import {
  formatClock,
  formatDay,
  formatRelativeDay,
  formatTimeOrDay,
} from "../../lib/format";

/**
 * The times and days the samples show, written by the same formatters the
 * screens use (`lib/format`), so a kit page reads the way the app does: the
 * phone's own clock (12 or 24 hours) and its own order of day and month
 * (AD0-88). The moment is fixed, and read in UTC, so a capture says the same
 * thing on every run and in every zone.
 */
const NOW = Date.UTC(2026, 9, 27, 10, 0);
const CONTEXT = { now: NOW, timeZone: "UTC" } as const;
const MS_PER_DAY = 86_400_000;

/** A moment `daysAgo` days before the samples' today, at a time of day. */
function moment(daysAgo: number, hour: number, minute: number): number {
  return Date.UTC(2026, 9, 27, hour, minute) - daysAgo * MS_PER_DAY;
}

/** A time of day, as the phone writes it: a message's time, a setting's value. */
export function sampleClock(hour: number, minute: number): string {
  return formatClock(moment(0, hour, minute), CONTEXT);
}

/** What a list row says of when its newest message came: the time today, else the day. */
export function sampleWhen(
  daysAgo: number,
  hour: number,
  minute: number,
): string {
  return formatTimeOrDay(moment(daysAgo, hour, minute), CONTEXT);
}

/** A day, as the phone writes it: "Oct 12" or "12 Oct", never two orders on one phone. */
export function sampleDay(daysAgo: number): string {
  return formatDay(moment(daysAgo, 12, 0), CONTEXT);
}

/** The label of a day in a timeline, "Today" for the samples' own. */
export function sampleRelativeDay(daysAgo: number): string {
  return formatRelativeDay(moment(daysAgo, 12, 0), CONTEXT);
}
