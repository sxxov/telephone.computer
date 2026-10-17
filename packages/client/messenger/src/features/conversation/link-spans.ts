import type { Span } from "./link-types";

// Web addresses, email addresses and phone numbers in message text. React
// Native's `Text` has data detectors on Android only, so one tested parser
// serves both platforms. A message is a few lines long and each pattern is
// linear in it (bounded repeats, no nested open-ended groups).
//
// Text in Chinese and Malay sits against ASCII with no space between ("请访问
// example.com吧"), so a boundary is the edge of an ASCII letter or digit, never
// of a Unicode letter, and a link is ASCII: the first character outside the
// set of a web address ends it. That never swallows the words after a link; an
// address pasted with raw non-ASCII characters is linked up to the first one.

const SCHEME_URL =
  /(?<![A-Za-z0-9])https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&()*+,;=%]+/giu;

const WWW_URL =
  /(?<![A-Za-z0-9./@-])www\.[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+(?::\d{1,5})?(?:[/?#][A-Za-z0-9\-._~:/?#[\]@!$&()*+,;=%]*)?/giu;

// A bare domain is a link when its top-level domain is one a person writes on
// purpose (`.com`, `.io`, a country's `.com.my`), or, for the short country and
// novelty domains that are also ordinary words ("hi.me", "ok.in"), when a path
// follows ("bit.ly/3xYz").
const BARE_DOMAIN =
  /(?<![A-Za-z0-9._@/-])(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+(?:com|net|org|edu|gov|io|app|dev|info|biz|xyz|link|shop|store|online|site)(?:\.[a-z]{2})?(?![A-Za-z0-9-]|\.[A-Za-z0-9])(?::\d{1,5})?(?:[/?#][A-Za-z0-9\-._~:/?#[\]@!$&()*+,;=%]*)?/giu;

const BARE_SHORT_DOMAIN =
  /(?<![A-Za-z0-9._@/-])(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+(?:my|sg|id|cn|hk|tw|jp|kr|uk|au|in|us|ly|me|co|ai|ph|th|vn|to|be|cc|tv)(?::\d{1,5})?\/[A-Za-z0-9\-._~:/?#[\]@!$&()*+,;=%]+/giu;

const EMAIL =
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{1,64}@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,24}(?![A-Za-z0-9-])/gu;

/** The patterns whose matches are web addresses, and whether the match already starts with its scheme. */
const URL_PATTERNS: readonly (readonly [RegExp, boolean])[] = [
  [SCHEME_URL, true],
  [WWW_URL, false],
  [BARE_DOMAIN, false],
  [BARE_SHORT_DOMAIN, false],
];

function count(text: string, char: string): number {
  return text.split(char).length - 1;
}

/**
 * A web address without the punctuation that ends the sentence around it: the
 * marks that follow it, and a closing bracket that has no opening one in it.
 */
function trimUrl(url: string): string {
  let end = url.length;
  for (;;) {
    const kept = url.slice(0, end);
    const last = kept.at(-1);
    if (last !== undefined && ".,;:!?".includes(last)) end -= 1;
    else if (last === ")" && count(kept, ")") > count(kept, "(")) end -= 1;
    else if (last === "]" && count(kept, "]") > count(kept, "[")) end -= 1;
    else return kept;
  }
}

/** Web addresses: with a scheme, with `www.`, or a bare domain (opened over https). */
export function urlSpans(text: string): readonly Span[] {
  const spans: Span[] = [];
  for (const [pattern, withScheme] of URL_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const kept = trimUrl(match[0]);
      if (withScheme && !/^https?:\/\/[A-Za-z0-9]/iu.test(kept)) continue;
      spans.push({
        start: match.index,
        end: match.index + kept.length,
        target: {
          kind: "url",
          href: withScheme ? kept : `https://${kept}`,
        },
      });
    }
  }
  return spans;
}

/** Email addresses, opened as `mailto:`. */
export function emailSpans(text: string): readonly Span[] {
  return [...text.matchAll(EMAIL)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    target: { kind: "email" as const, href: `mailto:${match[0]}` },
  }));
}

// A phone number is digits with the separators people write (a space, a
// hyphen, a dot, brackets around an area code), 7 to 15 digits (E.164's longest
// is 15). Many things look like that (a year range, a score, an order number),
// so a candidate must also be written like a number someone dials. The
// candidate is greedy (it runs on into the next number after a space), so the
// longest prefix that is written like a number is the one used.
const PHONE =
  /(?<![A-Za-z0-9+.,/-])(?:\+\d|\(\d|\d)[\d ().-]{5,20}\d(?![A-Za-z0-9])/gu;
/** The last digit of each group of digits in a candidate. */
const GROUP_END = /\d(?=[ ().-]+\d|$)/gu;

const MIN_DIGITS = 7;
const MAX_DIGITS = 15;
/** A domestic number with the trunk `0` (Malaysia, the UK, Singapore's 0-prefixed lines): 9 to 11 digits. */
const TRUNK_DIGITS = { least: 9, most: 11 } as const;
/** A national number written with marks has at most 11 digits (the longest is NANP with its country code). */
const NATIONAL_MAX_DIGITS = 11;
/** A mainland China mobile number: 11 digits, `1` and a digit from 3 to 9. */
const CHINA_MOBILE = /^1[3-9]\d{9}$/u;
/** Something written like a day (2026-10-17, 17-10-2026), whether or not the calendar has it: never a phone number. */
const DAY_SHAPED =
  /^(?:(?:19|20)\d{2}[-.]\d{1,2}[-.]\d{1,2}|\d{1,2}[-.]\d{1,2}[-.](?:19|20)\d{2})$/u;
/** Groups after the first have at least two digits ("012-345 6789", not "1-2-3-4-5-6-7"). */
const GROUP_MIN = 2;

/** Whether a number without a `+` is written like one: a trunk 0, a China mobile, or grouped with hyphens or brackets. */
function dialledAtHome(candidate: string, digits: string): boolean {
  if (CHINA_MOBILE.test(digits)) return true;
  if (
    digits.startsWith("0") &&
    digits.length >= TRUNK_DIGITS.least &&
    digits.length <= TRUNK_DIGITS.most
  )
    return true;
  const groups = candidate.split(/[ ().-]+/u).filter((group) => group !== "");
  const marked = candidate.includes("-") || candidate.includes("(");
  return (
    marked &&
    digits.length <= NATIONAL_MAX_DIGITS &&
    groups.length >= 2 &&
    groups.slice(1).every((group) => group.length >= GROUP_MIN)
  );
}

/** The `tel:` address of a candidate, or null when it is not written like a phone number. */
function phoneHref(candidate: string): string | null {
  const digits = candidate.replace(/\D/gu, "");
  if (digits.length < MIN_DIGITS || digits.length > MAX_DIGITS) return null;
  if (DAY_SHAPED.test(candidate)) return null;
  if (candidate.startsWith("+")) return `tel:+${digits}`;
  return dialledAtHome(candidate, digits) ? `tel:${digits}` : null;
}

/** The longest start of a greedy candidate that is a phone number: its text and address. */
function longestNumber(
  candidate: string,
): { text: string; href: string } | null {
  const ends = [...candidate.matchAll(GROUP_END)].map(
    (match) => match.index + 1,
  );
  for (const end of ends.reverse()) {
    const text = candidate.slice(0, end);
    const href = phoneHref(text);
    if (href !== null) return { text, href };
  }
  return null;
}

/** Phone numbers, opened as `tel:`. */
export function phoneSpans(text: string): readonly Span[] {
  const spans: Span[] = [];
  for (const match of text.matchAll(PHONE)) {
    const number = longestNumber(match[0]);
    if (number === null) continue;
    spans.push({
      start: match.index,
      end: match.index + number.text.length,
      target: { kind: "phone", href: number.href },
    });
  }
  return spans;
}
