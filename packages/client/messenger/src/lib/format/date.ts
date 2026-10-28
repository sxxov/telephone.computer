/**
 * Dates and times as the phone writes them: its own locale and calendar unless
 * a caller names a locale or a time zone (tests do). A time that cannot be read
 * is "", never "Invalid Date".
 */

/** The calendar a date is read on, and the moment it is read from. */
type DateContext = {
  /** Milliseconds since the epoch: "today", and the year a date leaves out. */
  readonly now: number;
  readonly locale?: string;
  readonly timeZone?: string;
};

/** How a clock or a calendar is read, for formats that need no "now". */
type DateZone = Omit<DateContext, "now">;

/** A time: an ISO string is read, a number is milliseconds since the epoch already. */
type At = string | number;

const MS_PER_DAY = 86_400_000;
const formatters = new Map<string, Intl.DateTimeFormat>();

/**
 * How long the phone's zone is trusted while its offset from UTC has not changed: a zone that has the same offset
 * today but other rules is followed within this time (a trip, a setting).
 */
const ZONE_TRUST_MS = 60_000;
let knownZone: { name: string; offset: number; at: number } | null = null;

/**
 * The phone's own time zone, read when asked: it changes while the app runs (travel, a setting), and a formatter
 * built for the old zone would keep it. Reading it builds a formatter, which costs about 5 ms on a phone and every
 * row of a list asks, so it is read again when the offset from UTC changes or after `ZONE_TRUST_MS`.
 */
function localZone(): string {
  const now = Date.now();
  const offset = new Date(now).getTimezoneOffset();
  if (
    knownZone !== null &&
    knownZone.offset === offset &&
    now - knownZone.at < ZONE_TRUST_MS
  )
    return knownZone.name;
  const name = new Intl.DateTimeFormat().resolvedOptions().timeZone;
  knownZone = { name, offset, at: now };
  return name;
}

/** The zone named, else the phone's own, so a formatter is always cached under the zone it really uses. */
function zonedIn<T extends r<DateZone>>(
  zone: T,
): T & { readonly timeZone: string } {
  return { ...zone, timeZone: zone.timeZone ?? localZone() };
}

/** One formatter per locale, zone and shape: building one costs far more than using it, and lists draw many. */
function formatterOf(
  zone: r<DateZone>,
  shape: string,
  options: r<Intl.DateTimeFormatOptions>,
): Intl.DateTimeFormat {
  const key = `${zone.locale ?? ""}|${zone.timeZone ?? ""}|${shape}`;
  const known = formatters.get(key);
  if (known !== undefined) return known;
  const made = new Intl.DateTimeFormat(zone.locale, {
    ...options,
    ...(zone.timeZone === undefined ? {} : { timeZone: zone.timeZone }),
  });
  formatters.set(key, made);
  return made;
}

function instantOf(at: At): number {
  return typeof at === "number" ? at : Date.parse(at);
}

type Day = { readonly year: number; readonly number: number };

/** The calendar day of an instant on the phone's clock: its year, and a count of days that is the same for the same day. */
function dayOf(instant: number, zone: r<DateZone>): Day {
  const parts = formatterOf({ ...zone, locale: "en-u-nu-latn" }, "parts", {
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(instant);
  const part = (type: string) =>
    Number(parts.find((one) => one.type === type)?.value);
  const year = part("year");
  return {
    year,
    number: Math.round(
      Date.UTC(year, part("month") - 1, part("day")) / MS_PER_DAY,
    ),
  };
}

/**
 * The day a message or memory is from: the day and the month in the phone's
 * language ("12 Oct"), with the year when it is not this year ("12 Oct 2025").
 */
export function formatDay(at: At, context: r<DateContext>): string {
  const instant = instantOf(at);
  if (Number.isNaN(instant)) return "";
  const zone = zonedIn(context);
  const withYear = dayOf(instant, zone).year !== dayOf(zone.now, zone).year;
  return formatterOf(zone, withYear ? "day-year" : "day", {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
  }).format(instant);
}

/** The day and the month and never the year, for a day within the period a screen is about ("Nov 3"). */
export function formatMonthDay(at: At, zone: r<DateZone> = {}): string {
  const instant = instantOf(at);
  if (Number.isNaN(instant)) return "";
  return formatterOf(zonedIn(zone), "month-day", {
    day: "numeric",
    month: "short",
  }).format(instant);
}

/** The time of day on the phone's clock ("9:03 am" or "09:03", as the phone's region writes it). */
export function formatClock(at: At, zone: r<DateZone> = {}): string {
  const instant = instantOf(at);
  if (Number.isNaN(instant)) return "";
  return formatterOf(zonedIn(zone), "clock", { timeStyle: "short" }).format(
    instant,
  );
}

/** A message's day and its time ("12 Oct, 09:03"). */
export function formatDayTime(at: At, context: r<DateContext>): string {
  const day = formatDay(at, context);
  return day === "" ? "" : `${day}, ${formatClock(at, context)}`;
}

/** How many calendar days before today a time is (0 is today); NaN when the time is unreadable. */
function daysAgo(at: At, context: r<DateContext>): number {
  const instant = instantOf(at);
  if (Number.isNaN(instant)) return Number.NaN;
  const zone = zonedIn(context);
  return dayOf(zone.now, zone).number - dayOf(instant, zone).number;
}

/** The label of a day in a timeline: "Today", "Yesterday", then the day ("3 Oct", "3 Oct 2025"). */
export function formatRelativeDay(at: At, context: r<DateContext>): string {
  const ago = daysAgo(at, context);
  if (Number.isNaN(ago)) return "";
  if (ago === 0) return "Today";
  return ago === 1 ? "Yesterday" : formatDay(at, context);
}

/** What a row says of when something happened: its time today, otherwise its day. */
export function formatTimeOrDay(at: At, context: r<DateContext>): string {
  const ago = daysAgo(at, context);
  if (Number.isNaN(ago)) return "";
  return ago === 0 ? formatClock(at, context) : formatDay(at, context);
}
