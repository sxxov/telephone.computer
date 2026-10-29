import { expect, test } from "bun:test";
import { FIRST_PAINT_BUDGET_MS } from "../../../packages/client/messenger/src/limits";
import {
  firstPaintHolds,
  useFirstPaint,
} from "../../../packages/client/messenger/src/features/conversation/first-paint";
import { openingRange } from "../../../packages/client/messenger/src/features/conversation/memory-marks";
import { message } from "./read-model.support";
import { fakeTimers } from "./timers.support";
import { mount } from "./ui.support";

// The conversation draws its first page once the reads its first paint holds have answered (OWN-6, T13), so nothing
// arrives into a drawn list and moves it.

test("the timeline is drawn once its page and every read its first paint holds have answered, or the budget for them has run out; never before the page, and never hidden again once drawn", () => {
  const timers = fakeTimers();
  let page = true;
  let rest: boolean[] = [true, false];
  const seen: boolean[] = [];
  const probe = () => {
    seen.push(useFirstPaint(page, rest, timers));
    return null;
  };
  const shown = mount(probe as never, {});
  shown.flush();
  // The page is in; one read has not answered.
  expect(seen.at(-1)).toBe(false);
  rest = [true, true];
  shown.update({});
  shown.flush();
  expect(seen.at(-1)).toBe(true);
  // Once drawn, a read that is asked again does not take it away, nor does the page's being read again.
  rest = [false];
  page = false;
  shown.update({});
  shown.flush();
  expect(seen.at(-1)).toBe(true);
  shown.unmount();
});

test("a slow or absent network never holds the messages back: the budget, counted from the page's arrival, draws them; nothing is drawn before the page", () => {
  const timers = fakeTimers();
  let page = false;
  const seen: boolean[] = [];
  const probe = () => {
    seen.push(useFirstPaint(page, [false], timers));
    return null;
  };
  const shown = mount(probe as never, {});
  shown.flush();
  // The budget does not run before the page is in.
  timers.advance(FIRST_PAINT_BUDGET_MS * 2);
  shown.update({});
  shown.flush();
  expect(seen.at(-1)).toBe(false);
  page = true;
  shown.update({});
  shown.flush();
  expect(seen.at(-1)).toBe(false);
  timers.advance(FIRST_PAINT_BUDGET_MS - 1);
  shown.update({});
  shown.flush();
  expect(seen.at(-1)).toBe(false);
  timers.advance(1);
  shown.update({});
  shown.flush();
  expect(seen.at(-1)).toBe(true);
  shown.unmount();
});

test("a stored page draws in the first frame, warm or cold, with no skeleton and no hold: the first paint holds only the page's own reads, never the groups' places or the saved sends", () => {
  // Every read of the page itself has answered; the replyable groups' read is still draining its pages and the saved sends are still out.
  const reads = {
    sendersPending: false,
    quotesPending: false,
    reactionsRead: true,
    memoriesPending: false,
    groupsPending: true,
    sendsLoading: true,
  };
  expect(firstPaintHolds(reads)).toEqual([true, true, true, true]);
  const timers = fakeTimers();
  const seen: boolean[] = [];
  const probe = () => {
    seen.push(useFirstPaint(true, firstPaintHolds(reads), timers));
    return null;
  };
  const shown = mount(probe as never, {});
  shown.flush();
  // The first frame draws the list: the groups arrive into their slots later, and a late one moves no visible row (`late-group.unit.test.ts`).
  expect(seen.at(0)).toBe(true);
  expect(seen.at(-1)).toBe(true);
  shown.unmount();
  // The page's own reads still hold it, within the budget (names, quotes, reactions, memories).
  for (const held of [
    { sendersPending: true },
    { quotesPending: true },
    { reactionsRead: false },
    { memoriesPending: true },
  ])
    expect(firstPaintHolds({ ...reads, ...held })).toContain(false);
});

test("before the list says what is on screen it is at its newest message, so the newest block's memories, reactions and stars are read with the first page", () => {
  expect(openingRange([])).toBeNull();
  const events = [message(3), message(11), message(7)];
  expect(openingRange(events)).toEqual({ newest: "11", oldest: "11" });
});
