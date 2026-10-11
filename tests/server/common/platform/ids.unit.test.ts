import { expect, spyOn, test } from "bun:test";
import { uuidv7 } from "@server/common/platform/ids";

test("uuidv7 has the timestamp, version and variant layout", () => {
  const now = Date.now() + 1;
  const clock = spyOn(Date, "now").mockReturnValue(now);
  try {
    const id = uuidv7();
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(parseInt(id.replaceAll("-", "").slice(0, 12), 16)).toBe(now);
  } finally {
    clock.mockRestore();
  }
});

test("uuidv7 ids remain unique and ordered within a tick and across clock rollback", () => {
  const now = Date.now() + 2;
  const clock = spyOn(Date, "now").mockReturnValue(now);
  try {
    const ids = Array.from({ length: 1024 }, () => uuidv7());
    clock.mockReturnValue(now - 1);
    ids.push(uuidv7());
    clock.mockReturnValue(now + 1);
    ids.push(uuidv7());
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([...ids].sort());
  } finally {
    clock.mockRestore();
  }
});
