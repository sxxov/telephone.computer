import { expect, test } from "bun:test";
import {
  drainWants,
  pagedState,
  pagedStep,
} from "../../../packages/client/messenger/src/lib/query/paged-read";

test("a paged list is pending, failed, empty or ready, and rows already in hand survive a later failure", () => {
  const read = (isPending: boolean, isError: boolean) => ({
    isPending,
    isError,
  });
  expect(pagedState(read(true, false), 0)).toBe("pending");
  expect(pagedState(read(false, true), 0)).toBe("failed");
  expect(pagedState(read(false, true), 5)).toBe("ready");
  expect(pagedState(read(false, false), 0)).toBe("empty");
  expect(pagedState(read(false, false), 5)).toBe("ready");
});

test("a drain wants pages for as long as it is unmet: always for all, below a count, until a test holds", () => {
  expect(drainWants(undefined, [1, 2, 3])).toBe(false);
  expect(drainWants("all", [])).toBe(true);
  expect(drainWants({ until: 3 }, [1, 2])).toBe(true);
  expect(drainWants({ until: 3 }, [1, 2, 3])).toBe(false);
  expect(drainWants({ until: (rows) => rows.includes(9) }, [1, 2])).toBe(true);
  expect(drainWants({ until: (rows) => rows.includes(9) }, [1, 9])).toBe(false);
});

test("a read does nothing while in flight, starts again on an access change, and reads on only when it may", () => {
  const idle = { isError: false, isFetching: false, hasNextPage: true };
  const none = { reset: false, more: false };
  expect(
    pagedStep({ ...idle, isFetching: true }, { reset: true, more: true }),
  ).toBe("wait");
  expect(pagedStep(idle, { reset: true, more: true })).toBe("reset");
  expect(pagedStep(idle, { reset: false, more: true })).toBe("fetch");
  expect(pagedStep(idle, none)).toBe("wait");
  expect(
    pagedStep({ ...idle, hasNextPage: false }, { reset: false, more: true }),
  ).toBe("wait");
  // A failed read is not asked again by itself.
  expect(
    pagedStep({ ...idle, isError: true }, { reset: false, more: true }),
  ).toBe("wait");
});
