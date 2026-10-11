// The old Messenger view retains its real five-second read deadline; replaced at M2e.
import { expect, test } from "bun:test";
import {
  flush,
  scope,
  target,
  input,
  draftsFor,
  makeView,
  ready,
} from "./common-suggestion-view.support.js";
import type { ReadCall } from "./common-suggestion-view.support.js";

test("times out at five seconds but holds the read slot until the actual request settles", async () => {
  const selectedScope = scope();
  const drafts = draftsFor(selectedScope);
  const calls: ReadCall[] = [];
  const view = makeView(drafts, calls);
  const a = target("message-a", "1", "A");
  const b = target("message-b", "2", "B");
  const current = input(selectedScope, [a, b]);

  view.show(current, a.source);
  await flush();
  const first = calls[0];
  if (first === undefined)
    throw new Error("Timed suggestion read did not start");
  await new Promise<void>((resolve: r<() => void>) =>
    setTimeout(resolve, 5_100),
  );
  expect(first.signal.aborted).toBe(true);
  expect(view.snapshot(current)?.state).toMatchObject({
    kind: "unavailable",
    retryable: true,
  });

  view.show(current, b.source);
  await flush();
  expect(calls).toHaveLength(1);
  first.result.resolve(ready(first, "timed out A"));
  await flush();
  const second = calls[1];
  if (second === undefined)
    throw new Error("Queued target B read did not start");
  expect(second.request.source).toEqual(b.source);
  second.result.resolve(ready(second, "current B"));
  await flush();
  await view.close();
}, 8_000);
