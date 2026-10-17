import { dateSpans } from "./date-spans";
import type { LinkTarget, Span, TextPart } from "./link-types";
import { emailSpans, phoneSpans, urlSpans } from "./link-spans";

export type { LinkTarget, TextPart } from "./link-types";

// The links in a message's text (NU-08): web addresses, email addresses, phone
// numbers and dates that name a day. Each is found in the text on the phone,
// by a parser that is the same on both platforms; the message never leaves it.

/**
 * The spans to link, in text order. Where two overlap the one that starts
 * first wins, and of two that start together the longer; a number inside a
 * web address, or a date inside a phone number, is not a link of its own.
 */
function chosen(spans: readonly Span[]): readonly Span[] {
  const ordered = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
  const picked: Span[] = [];
  let reached = 0;
  for (const span of ordered) {
    if (span.start < reached) continue;
    picked.push(span);
    reached = span.end;
  }
  return picked;
}

/**
 * A message's text as plain and linked pieces, in order. `sentAt` is when it
 * was sent (epoch milliseconds), which fixes the year of a date written
 * without one. Text without a link is one plain piece.
 */
export function messageParts(
  text: string,
  sentAt: number,
): readonly TextPart[] {
  const spans = chosen([
    ...urlSpans(text),
    ...emailSpans(text),
    ...dateSpans(text, sentAt),
    ...phoneSpans(text),
  ]);
  const parts: TextPart[] = [];
  let at = 0;
  for (const span of spans) {
    if (span.start > at)
      parts.push({ kind: "text", text: text.slice(at, span.start) });
    parts.push({
      kind: "link",
      text: text.slice(span.start, span.end),
      target: span.target,
    });
    at = span.end;
  }
  if (at < text.length) parts.push({ kind: "text", text: text.slice(at) });
  return parts;
}

/** Calendar's own time zero, in epoch milliseconds: 1 January 2001 (UTC). */
const APPLE_REFERENCE_MS = Date.UTC(2001, 0, 1);
const MS_PER_SECOND = 1000;

/**
 * The address the system opens for a link. A date is Calendar on that day:
 * `calshow:` with seconds since 2001 on iOS, and the calendar provider's time
 * address (epoch milliseconds) on Android.
 */
export function hrefOf(
  target: r<LinkTarget>,
  platform: "ios" | "android",
): string {
  if (target.kind !== "date") return target.href;
  return platform === "ios"
    ? `calshow:${String((target.at - APPLE_REFERENCE_MS) / MS_PER_SECOND)}`
    : `content://com.android.calendar/time/${String(target.at)}`;
}

/** What a screen reader says for a link's action: what it does, and with what. */
export function linkLabel(
  part: r<Extract<TextPart, { kind: "link" }>>,
): string {
  switch (part.target.kind) {
    case "url":
      return `Open ${part.text}`;
    case "email":
      return `Email ${part.text}`;
    case "phone":
      return `Call ${part.text}`;
    case "date":
      return `Show ${part.text} in Calendar`;
  }
}

/** The links among a message's parts, in order. */
export function linksOf(
  parts: readonly r<TextPart>[],
): readonly Extract<TextPart, { kind: "link" }>[] {
  return parts.filter(
    (part): part is Extract<TextPart, { kind: "link" }> => part.kind === "link",
  );
}
