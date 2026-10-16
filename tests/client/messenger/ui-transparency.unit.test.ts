import { expect, test } from "bun:test";
import { createTransparencyStore } from "../../../packages/client/messenger/src/ui/theme/transparency";

/** AccessibilityInfo as the test drives it: reads settle when told to. */
function fakeInfo() {
  let settle: (value: boolean) => void = () => undefined;
  let fail: (error: unknown) => void = () => undefined;
  let emit: (reduced: boolean) => void = () => undefined;
  return {
    info: {
      isReduceTransparencyEnabled: () =>
        new Promise<boolean>((resolve, reject) => {
          settle = resolve;
          fail = reject;
        }),
      addEventListener: (
        _event: "reduceTransparencyChanged",
        handler: (reduced: boolean) => void,
      ) => {
        emit = handler;
        return { remove: () => undefined };
      },
    },
    settle: (value: boolean) => settle(value),
    fail: (error: unknown) => fail(error),
    emit: (reduced: boolean) => emit(reduced),
  };
}

const tick = () => new Promise<void>((resolve) => queueMicrotask(resolve));

test("surfaces stay opaque until the system says transparency is not reduced", async () => {
  const system = fakeInfo();
  const store = createTransparencyStore(system.info, () => undefined);
  expect(store.getSnapshot()).toBe(true);
  system.settle(false);
  await tick();
  expect(store.getSnapshot()).toBe(false);
});

test("a person who turns Reduce Transparency on gets opaque surfaces, and listeners hear of it", async () => {
  const system = fakeInfo();
  const store = createTransparencyStore(system.info, () => undefined);
  system.settle(false);
  await tick();
  let heard = 0;
  const stop = store.subscribe(() => {
    heard += 1;
  });
  system.emit(true);
  expect(store.getSnapshot()).toBe(true);
  expect(heard).toBe(1);
  // The same value again is not a change.
  system.emit(true);
  expect(heard).toBe(1);
  stop();
  system.emit(false);
  expect(heard).toBe(1);
  expect(store.getSnapshot()).toBe(false);
});

test("a change that arrives before the first read wins over that read", async () => {
  const system = fakeInfo();
  const store = createTransparencyStore(system.info, () => undefined);
  system.emit(false);
  system.settle(true);
  await tick();
  expect(store.getSnapshot()).toBe(false);
});

test("a failed read keeps surfaces opaque and reports the error", async () => {
  const system = fakeInfo();
  const reported: unknown[] = [];
  const store = createTransparencyStore(system.info, (error: unknown) =>
    reported.push(error),
  );
  const failure = new Error("unavailable");
  system.fail(failure);
  await tick();
  expect(store.getSnapshot()).toBe(true);
  expect(reported).toEqual([failure]);
});
