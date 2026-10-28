import { expect, test } from "bun:test";
import {
  badgeCap,
  bytesText,
  compactCount,
  countText,
  grouped,
} from "../../../packages/client/messenger/src/lib/format";
import { plural } from "../../../packages/client/messenger/src/lib/format/plural";
import { NATIVE_UNREAD_COUNT_MAX } from "@common/contracts/limits";

test("a count is grouped by thousands the same way on every device", () => {
  expect(grouped(0)).toBe("0");
  expect(grouped(999)).toBe("999");
  expect(grouped(1000)).toBe("1,000");
  expect(grouped(1_234_567)).toBe("1,234,567");
});

test("a noun is singular for one and plural otherwise, with an irregular plural when named", () => {
  expect(plural(1, "member")).toBe("member");
  expect(plural(0, "member")).toBe("members");
  expect(plural(2, "member")).toBe("members");
  expect(plural(1, "person", "people")).toBe("person");
  expect(plural(3, "person", "people")).toBe("people");
});

test("a count with its noun groups the number and agrees the noun", () => {
  expect(countText(1, "chat")).toBe("1 chat");
  expect(countText(120, "chat")).toBe("120 chats");
  expect(countText(18_000, "message")).toBe("18,000 messages");
  expect(countText(0, "person", "people")).toBe("0 people");
});

test("a size is bytes up to a kilobyte, then kilobytes, then megabytes, with a decimal only when it is not zero", () => {
  expect(bytesText(0)).toBe("0 B");
  expect(bytesText(1023)).toBe("1023 B");
  expect(bytesText(1024)).toBe("1 KB");
  expect(bytesText(1536)).toBe("1.5 KB");
  expect(bytesText(12.3 * 1024)).toBe("12.3 KB");
  expect(bytesText(1024 * 1024)).toBe("1 MB");
  expect(bytesText(3.4 * 1024 * 1024)).toBe("3.4 MB");
  expect(bytesText(25 * 1024 * 1024)).toBe("25 MB");
});

test("a badge count stops at the native cap, which reads as the number below it and a plus", () => {
  expect(badgeCap(0)).toBe("0");
  expect(badgeCap(NATIVE_UNREAD_COUNT_MAX - 1)).toBe(
    String(NATIVE_UNREAD_COUNT_MAX - 1),
  );
  expect(badgeCap(NATIVE_UNREAD_COUNT_MAX)).toBe(
    `${String(NATIVE_UNREAD_COUNT_MAX - 1)}+`,
  );
  expect(badgeCap(NATIVE_UNREAD_COUNT_MAX + 50)).toBe(
    `${String(NATIVE_UNREAD_COUNT_MAX - 1)}+`,
  );
});

test("a large count is short: grouped under ten thousand, then K and M cut down, never rounded up", () => {
  expect(compactCount(23)).toBe("23");
  expect(compactCount(9_999)).toBe("9,999");
  expect(compactCount(10_000)).toBe("10K");
  expect(compactCount(12_500)).toBe("12.5K");
  expect(compactCount(999_999)).toBe("999.9K");
  expect(compactCount(1_000_000)).toBe("1M");
  expect(compactCount(5_000_000)).toBe("5M");
  expect(compactCount(4_999_999)).toBe("4.9M");
  expect(compactCount(1_250_000)).toBe("1.2M");
});
