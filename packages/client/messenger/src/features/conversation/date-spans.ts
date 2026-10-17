import type { Span } from "./link-types";

// Dates in message text that name a day: numeric (2026-10-17, 17/10/2026),
// with a month name in English or Malay (17 Oct, October 17th, 17 Mac 2026),
// and in Chinese (2026年10月17日, 10月17号). A date opens Calendar on that day.
// Words for days ("tomorrow", "Friday") name no day by themselves and are left
// as text.

/** The months by every name a message uses for them: English and Malay, in full and abbreviated. */
const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  januari: 1,
  feb: 2,
  february: 2,
  februari: 2,
  mar: 3,
  march: 3,
  mac: 3,
  apr: 4,
  april: 4,
  may: 5,
  mei: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  julai: 7,
  aug: 8,
  august: 8,
  ogo: 8,
  ogos: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  okt: 10,
  oktober: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
  dis: 12,
  disember: 12,
};

// Longest names first, so "October" is never read as "Oct" and a stray "ober".
const MONTH_NAMES = Object.keys(MONTHS)
  .sort((a, b) => b.length - a.length)
  .join("|");

/** What may not follow a year: another digit, a date separator and digit, or the Chinese year mark. */
const YEAR_END = "(?!\\d|[-/.]\\d|年)";

const ISO = /(?<![\d./-])(\d{4})-(\d{1,2})-(\d{1,2})(?!\d|[-/.]\d)/gu;
const SLASHED =
  /(?<![\d./-])(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})(?!\d|[-/.]\d)/gu;
const DOTTED_OR_HYPHENATED =
  /(?<![\d./-])(\d{1,2})([.-])(\d{1,2})\2(\d{4})(?!\d|[-/.]\d)/gu;
const DAY_FIRST = new RegExp(
  `(?<![A-Za-z0-9])(\\d{1,2})(?:st|nd|rd|th)?(?:[ \\t]+of)?[ \\t]+(${MONTH_NAMES})(?![A-Za-z])\\.?(?:,?[ \\t]+(\\d{4})${YEAR_END})?`,
  "giu",
);
const MONTH_FIRST = new RegExp(
  `(?<![A-Za-z0-9])(${MONTH_NAMES})(?![A-Za-z])\\.?[ \\t]+(\\d{1,2})(?:st|nd|rd|th)?(?![\\d:])(?:,?[ \\t]+(\\d{4})${YEAR_END})?`,
  "giu",
);
const CHINESE = /(?:(\d{4}) ?年 ?)?(\d{1,2}) ?月 ?(\d{1,2}) ?[日号號]/gu;

const YEARS = { first: 1900, last: 2100 } as const;
const TWO_DIGIT_CENTURY = 2000;
/** A year-less date means the occurrence nearest the message, a year back or ahead at most. */
const YEAR_REACH = 1;

/** The day as local midnight in epoch milliseconds, or null when the calendar has no such day. */
function dayAt(year: number, month: number, day: number): number | null {
  if (year < YEARS.first || year > YEARS.last) return null;
  const date = new Date(year, month - 1, day);
  const real =
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day;
  return real ? date.getTime() : null;
}

/** The nearest occurrence of a month and day to the message's own day, or null when it has none in reach (29 February). */
function nearest(month: number, day: number, sentAt: number): number | null {
  if (Number.isNaN(sentAt)) return null;
  const year = new Date(sentAt).getFullYear();
  let best: number | null = null;
  for (let step = -YEAR_REACH; step <= YEAR_REACH; step += 1) {
    const at = dayAt(year + step, month, day);
    if (at === null) continue;
    if (best === null || Math.abs(at - sentAt) < Math.abs(best - sentAt))
      best = at;
  }
  return best;
}

/** A day of a month, with the year when the message gave one. */
function resolve(parts: r<Written>, sentAt: number): number | null {
  if (parts.year === undefined) return nearest(parts.month, parts.day, sentAt);
  const year = Number(parts.year);
  return dayAt(
    parts.year.length === 2 ? TWO_DIGIT_CENTURY + year : year,
    parts.month,
    parts.day,
  );
}

/** "May" the month and not "may" the verb: the lower-case word is left as text. */
function isVerb(name: string): boolean {
  return name === "may";
}

function named(name: string | undefined): number | null {
  if (name === undefined || isVerb(name)) return null;
  return MONTHS[name.toLowerCase()] ?? null;
}

type Groups = readonly (string | undefined)[];
/** A day as a message wrote it: the year if it had one, else only the month and day. */
type Written = { year: string | undefined; month: number; day: number };

/** Day and month as the numbers give them: day first, unless only a month first reads as a date (10/20/2026). */
function dayAndMonth(first: number, second: number): [number, number] {
  return second > 12 && first <= 12 ? [second, first] : [first, second];
}

/** A day and month in the order written, with a year: the day first unless only the other order is a date. */
function numeric(
  groups: Groups,
  at: r<{ first: number; second: number; year: number }>,
): Written {
  const [day, month] = dayAndMonth(
    Number(groups[at.first]),
    Number(groups[at.second]),
  );
  return { year: groups[at.year], month, day };
}

/** How each way of writing a date is found, and what day it reads as (null when a name is not a month). */
const FORMS: readonly {
  pattern: RegExp;
  read: (groups: Groups) => Written | null;
}[] = [
  {
    pattern: ISO,
    read: (g) => ({ year: g[1], month: Number(g[2]), day: Number(g[3]) }),
  },
  {
    pattern: SLASHED,
    read: (g) => numeric(g, { first: 1, second: 2, year: 3 }),
  },
  {
    pattern: DOTTED_OR_HYPHENATED,
    read: (g) => numeric(g, { first: 1, second: 3, year: 4 }),
  },
  {
    pattern: DAY_FIRST,
    read: (g) => {
      const month = named(g[2]);
      return month === null ? null : { year: g[3], month, day: Number(g[1]) };
    },
  },
  {
    pattern: MONTH_FIRST,
    read: (g) => {
      const month = named(g[1]);
      return month === null ? null : { year: g[3], month, day: Number(g[2]) };
    },
  },
  {
    pattern: CHINESE,
    read: (g) => ({ year: g[1], month: Number(g[2]), day: Number(g[3]) }),
  },
];

/**
 * Dates that name a day. `sentAt` is when the message was sent (epoch
 * milliseconds): a date without a year is the occurrence nearest that day.
 */
export function dateSpans(text: string, sentAt: number): readonly Span[] {
  const spans: Span[] = [];
  for (const form of FORMS) {
    for (const match of text.matchAll(form.pattern)) {
      const written = form.read(match);
      const at = written === null ? null : resolve(written, sentAt);
      if (at === null) continue;
      spans.push({
        start: match.index,
        end: match.index + match[0].length,
        target: { kind: "date", at },
      });
    }
  }
  return spans;
}
