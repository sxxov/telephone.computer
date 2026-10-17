import { expect, test } from "bun:test";
import {
  hrefOf,
  linkLabel,
  linksOf,
  messageParts,
  type LinkTarget,
  type TextPart,
} from "../../../packages/client/messenger/src/features/conversation/message-links";

// Links in a message's text (NU-08): web addresses, email addresses, phone
// numbers and dates that name a day, in English, Chinese and Malay text. The
// parser is the same on both platforms; it runs on the phone, on text that
// never leaves it.

/** When the messages below were sent: the year of a date written without one comes from it. */
const SENT = new Date(2026, 9, 17, 8, 0).getTime();
const day = (year: number, month: number, date: number): number =>
  new Date(year, month - 1, date).getTime();

type Link = Extract<TextPart, { kind: "link" }>;
const linked = (text: string, sentAt = SENT): readonly Link[] =>
  linksOf(messageParts(text, sentAt));
const texts = (text: string): readonly string[] =>
  linked(text).map((link: Link) => link.text);
const targets = (text: string): readonly LinkTarget[] =>
  linked(text).map((link: Link) => link.target);

test("text without a link is one plain piece, and the pieces always add back up to the text", () => {
  const plain = "Lunch at 12, bring the durian";
  expect(messageParts(plain, SENT)).toEqual([{ kind: "text", text: plain }]);
  expect(messageParts("", SENT)).toEqual([]);
  const mixed =
    "Menu: https://example.com/menu, call 012-345 6789 on 17 Oct. Thanks!";
  const parts = messageParts(mixed, SENT);
  expect(parts.map((part: TextPart) => part.text).join("")).toBe(mixed);
  expect(parts.map((part: TextPart) => part.kind)).toEqual([
    "text",
    "link",
    "text",
    "link",
    "text",
    "link",
    "text",
  ]);
});

test("a web address with a scheme is linked, without the punctuation of the sentence around it", () => {
  expect(texts("Check https://example.com/menu?lang=en, then call.")).toEqual([
    "https://example.com/menu?lang=en",
  ]);
  expect(texts("Is it http://example.com?")).toEqual(["http://example.com"]);
  // A closing bracket belongs to the address only when the address opens one.
  expect(texts("(see https://example.com/a)")).toEqual([
    "https://example.com/a",
  ]);
  expect(texts("https://en.wikipedia.org/wiki/Durian_(fruit)")).toEqual([
    "https://en.wikipedia.org/wiki/Durian_(fruit)",
  ]);
  expect(targets("HTTPS://Example.com/A")).toEqual([
    { kind: "url", href: "HTTPS://Example.com/A" },
  ]);
});

test("www and bare domains are linked and opened over https, but words that only look like domains are not", () => {
  expect(targets("see www.example.com and shop.example.com.my/promo")).toEqual([
    { kind: "url", href: "https://www.example.com" },
    { kind: "url", href: "https://shop.example.com.my/promo" },
  ]);
  expect(texts("short links like bit.ly/3xYz work")).toEqual(["bit.ly/3xYz"]);
  expect(texts("visit moh.gov.my today")).toEqual(["moh.gov.my"]);
  // Not addresses: abbreviations, versions, file names, numbers, words run together.
  for (const text of [
    "e.g. this",
    "i.e. that",
    "v1.2.3 is out",
    "see report.pdf",
    "3.5 stars",
    "Hi.me too",
    "ok.in a bit",
    "Mr.Tan said so",
  ])
    expect(linked(text)).toEqual([]);
});

test("only web addresses are linked: other schemes are text", () => {
  expect(linked("javascript:alert(1)")).toEqual([]);
  expect(linked("ftp://files.example.net/a.zip")).toEqual([]);
  expect(linked("file:///etc/passwd")).toEqual([]);
});

test("in Chinese text a link ends where the ASCII ends, and sits against the words with no space", () => {
  expect(texts("请访问https://example.com/menu，谢谢")).toEqual([
    "https://example.com/menu",
  ]);
  expect(texts("看看example.com吧")).toEqual(["example.com"]);
  expect(texts("网站是www.baidu.com。")).toEqual(["www.baidu.com"]);
  // An address pasted with raw Chinese characters is linked up to the first one.
  expect(texts("https://zh.example.com/维基")).toEqual([
    "https://zh.example.com/",
  ]);
});

test("in Malay text addresses are linked as in English", () => {
  expect(texts("Layari www.dbp.gov.my untuk maklumat lanjut.")).toEqual([
    "www.dbp.gov.my",
  ]);
  expect(texts("Sila hubungi aisha@example.com.my, terima kasih")).toEqual([
    "aisha@example.com.my",
  ]);
});

test("an email address is opened with mailto, and an incomplete one is text", () => {
  expect(targets("Email Aisha.R+kk@example.com.my.")).toEqual([
    { kind: "email", href: "mailto:Aisha.R+kk@example.com.my" },
  ]);
  expect(linked("meet @mum, or a@b")).toEqual([]);
  // The domain of an email is not also a web address.
  expect(linked("aisha@example.com")).toHaveLength(1);
});

test("phone numbers are linked as people write them: international, domestic, bracketed", () => {
  expect(targets("Call 012-345 6789 or +60 3-1234 5678.")).toEqual([
    { kind: "phone", href: "tel:0123456789" },
    { kind: "phone", href: "tel:+60312345678" },
  ]);
  expect(texts("Call 012-345 6789 or +60 3-1234 5678.")).toEqual([
    "012-345 6789",
    "+60 3-1234 5678",
  ]);
  expect(targets("(555) 010-0006 or 555-010-0006 or 0123456789")).toEqual([
    { kind: "phone", href: "tel:5550100006" },
    { kind: "phone", href: "tel:5550100006" },
    { kind: "phone", href: "tel:0123456789" },
  ]);
  expect(targets("+1 (555) 010-0006")).toEqual([
    { kind: "phone", href: "tel:+15550100006" },
  ]);
});

test("phone numbers sit against Chinese and Malay words", () => {
  expect(targets("电话是13800138000请打，或 +86 138 0013 8000")).toEqual([
    { kind: "phone", href: "tel:13800138000" },
    { kind: "phone", href: "tel:+8613800138000" },
  ]);
  expect(
    texts("Hubungi 012-345 6789 untuk maklumat, atau 03-1234 5678."),
  ).toEqual(["012-345 6789", "03-1234 5678"]);
});

test("what only looks like a phone number is not linked", () => {
  for (const text of [
    "2026 2027 2028",
    "1-2-3-4-5-6-7",
    "192.168.0.1",
    "RM 1,200.50 or RM 12,345,678",
    "at 08:44, 10:00-12:00",
    "order 20261017123456",
    "3.5 stars",
    "page 12-14",
  ])
    expect(linked(text)).toEqual([]);
});

test("a number that runs on into the next is cut at the longest part written like a number", () => {
  expect(texts("012-3456789 2026 is the year")).toEqual(["012-3456789"]);
  // Too many digits for a number with no plus: not a number.
  expect(linked("1234567890123456 or 0123456789012")).toEqual([]);
});

test("a date that names a day is linked, in the order and language it is written", () => {
  expect(targets("17 Oct")).toEqual([{ kind: "date", at: day(2026, 10, 17) }]);
  expect(targets("October 17th, 2026")).toEqual([
    { kind: "date", at: day(2026, 10, 17) },
  ]);
  expect(targets("on the 5th of Nov 2026")).toEqual([
    { kind: "date", at: day(2026, 11, 5) },
  ]);
  expect(targets("2026-11-05")).toEqual([
    { kind: "date", at: day(2026, 11, 5) },
  ]);
  expect(targets("25/12/2026 and 5.11.2026")).toEqual([
    { kind: "date", at: day(2026, 12, 25) },
    { kind: "date", at: day(2026, 11, 5) },
  ]);
  // Day first, as in Malaysia, unless only a month first is a date.
  expect(targets("3/4/2026")).toEqual([{ kind: "date", at: day(2026, 4, 3) }]);
  expect(targets("10/20/2026")).toEqual([
    { kind: "date", at: day(2026, 10, 20) },
  ]);
  expect(targets("17/10/26")).toEqual([
    { kind: "date", at: day(2026, 10, 17) },
  ]);
});

test("Malay and Chinese dates", () => {
  expect(targets("Mesyuarat 17 Mac 2027")).toEqual([
    { kind: "date", at: day(2027, 3, 17) },
  ]);
  expect(targets("5 Disember dan 31 Ogos 2026")).toEqual([
    { kind: "date", at: day(2026, 12, 5) },
    { kind: "date", at: day(2026, 8, 31) },
  ]);
  expect(targets("2026年10月17日见，或者10月18号")).toEqual([
    { kind: "date", at: day(2026, 10, 17) },
    { kind: "date", at: day(2026, 10, 18) },
  ]);
});

test("a date with no year is the occurrence nearest the day the message was sent", () => {
  // Sent on 17 October 2026: 5 January is the coming one, 15 October the one just gone.
  expect(targets("5 Jan")).toEqual([{ kind: "date", at: day(2027, 1, 5) }]);
  expect(targets("15 Oct")).toEqual([{ kind: "date", at: day(2026, 10, 15) }]);
  expect(targets("Mac 3")).toEqual([{ kind: "date", at: day(2027, 3, 3) }]);
  expect(linked("5 Jan", new Date(2026, 11, 28).getTime())[0]?.target).toEqual({
    kind: "date",
    at: day(2027, 1, 5),
  });
  expect(linked("5 Jan", new Date(2026, 0, 28).getTime())[0]?.target).toEqual({
    kind: "date",
    at: day(2026, 1, 5),
  });
  // With no send time a date with no year is left as text; one with a year is not.
  expect(linked("5 Jan", Number.NaN)).toEqual([]);
  expect(linked("5 Jan 2027", Number.NaN)).toHaveLength(1);
});

test("what only looks like a date is not linked", () => {
  for (const text of [
    "31 Feb 2026",
    "29 Feb",
    "3/4",
    "Mar 2026",
    "at 17:30",
    "tomorrow",
    "Friday",
    "I may 5 times",
    "version 1.2.2026.3",
    "2026-13-45",
  ])
    expect(linked(text)).toEqual([]);
  // "May" the month is a date, "may" the word is not.
  expect(targets("May 5")).toEqual([{ kind: "date", at: day(2026, 5, 5) }]);
});

test("a number inside an address is part of it, and a date beside a phone number is its own link", () => {
  expect(targets("https://example.com/2026-10-17/012-345-6789")).toEqual([
    { kind: "url", href: "https://example.com/2026-10-17/012-345-6789" },
  ]);
  expect(targets("+60 12-345 6789 on 17 Oct")).toEqual([
    { kind: "phone", href: "tel:+60123456789" },
    { kind: "date", at: day(2026, 10, 17) },
  ]);
  expect(texts("Order 2026-10-17 to a1b2@example.com")).toEqual([
    "2026-10-17",
    "a1b2@example.com",
  ]);
});

test("a very long message with no link is read in one pass", () => {
  const long = `${"word ".repeat(40_000)}tail`;
  const started = performance.now();
  expect(linked(long)).toEqual([]);
  const digits = "1".repeat(100_000);
  expect(linked(digits)).toEqual([]);
  expect(linked(`${"a.".repeat(50_000)}x`)).toEqual([]);
  // A time is recorded for the notes, not gated: the point is that it finishes.
  expect(performance.now() - started).toBeLessThan(5000);
});

test("the system opens a link at its address, and a date opens Calendar on its day", () => {
  expect(hrefOf({ kind: "url", href: "https://example.com" }, "ios")).toBe(
    "https://example.com",
  );
  expect(hrefOf({ kind: "phone", href: "tel:+60312345678" }, "android")).toBe(
    "tel:+60312345678",
  );
  expect(hrefOf({ kind: "email", href: "mailto:a@b.co" }, "ios")).toBe(
    "mailto:a@b.co",
  );
  // iOS counts seconds from 1 January 2001 (UTC); Android names the instant in milliseconds.
  const second = Date.UTC(2001, 0, 2);
  expect(hrefOf({ kind: "date", at: second }, "ios")).toBe("calshow:86400");
  expect(hrefOf({ kind: "date", at: second }, "android")).toBe(
    `content://com.android.calendar/time/${String(second)}`,
  );
});

test("a link's action for a screen reader says what it does", () => {
  const [web, mail, phone, date] = linksOf(
    messageParts("https://example.com a@b.co 012-345 6789 17 Oct", SENT),
  );
  expect(
    [web, mail, phone, date].map((link) => link && linkLabel(link)),
  ).toEqual([
    "Open https://example.com",
    "Email a@b.co",
    "Call 012-345 6789",
    "Show 17 Oct in Calendar",
  ]);
});
