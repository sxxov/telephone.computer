import { afterEach, expect, spyOn, test } from "bun:test";
import type { Timers } from "../../../packages/client/messenger/src/timers";
import { kitModule } from "./ui-kit.support";
import { env, load, mount } from "./ui.support";

// The kit's hooks (ui-library.md §5.1): one Reduce Motion reader for the app
// (DL-16), and the clock a countdown reads. `useAnnounce` is pinned with the
// screens that announce (chat-settings-views).

const { useReducedMotion, useNow, useMinute } = (await kitModule(
  "hooks/index.ts",
)) as unknown as {
  useReducedMotion: () => { readonly current: boolean | null };
  useNow: (running: boolean) => number;
  useMinute: (timers: Timers) => number;
};

afterEach(() => {
  env.native.reduceMotion = false;
});

test("the kit's hooks are what its barrel exports", async () => {
  const barrel = await load("index.ts", "useReducedMotion");
  expect(barrel).toBe(useReducedMotion as unknown as typeof barrel);
});

test("useReducedMotion is null until the system answers, then follows the setting, and stops listening when its screen goes", async () => {
  env.native.reduceMotion = true;
  const seen: (boolean | null)[] = [];
  let reduced: { readonly current: boolean | null } | undefined;
  const view = mount(() => {
    reduced = useReducedMotion();
    seen.push(reduced.current);
    return null;
  }, {});
  expect(seen).toEqual([null]);
  view.flush();
  await new Promise((resolve) => setTimeout(resolve, 0));
  view.flush();
  // Answered: the caller is drawn again with the setting.
  expect(seen.at(-1)).toBe(true);
  // A change reaches a handler at once, and draws the caller again.
  env.native.accessibility.get("reduceMotionChanged")?.(false);
  expect(reduced?.current).toBe(false);
  view.flush();
  expect(seen.at(-1)).toBe(false);
  view.unmount();
  expect(env.native.accessibility.has("reduceMotionChanged")).toBe(false);
});

test("useNow reads the clock every second while running, and not at all while stopped", () => {
  const now = spyOn(Date, "now");
  now.mockReturnValue(1_000);
  const timers: (() => void)[] = [];
  const interval = spyOn(globalThis, "setInterval").mockImplementation(((
    tick: () => void,
    every: number,
  ) => {
    expect(every).toBe(1000);
    timers.push(tick);
    return timers.length as unknown as ReturnType<typeof setInterval>;
  }) as typeof setInterval);
  const cleared = spyOn(globalThis, "clearInterval").mockImplementation(
    () => undefined,
  );
  try {
    const seen: number[] = [];
    const view = mount(
      (props) => {
        seen.push(useNow(props.running as boolean));
        return null;
      },
      { running: false },
    );
    view.flush();
    expect(timers).toHaveLength(0);
    view.update({ running: true });
    view.flush();
    now.mockReturnValue(2_000);
    timers[0]?.();
    view.flush();
    expect(seen.at(-1)).toBe(2_000);
    view.update({ running: false });
    view.flush();
    expect(cleared).toHaveBeenCalledTimes(1);
  } finally {
    now.mockRestore();
    interval.mockRestore();
    cleared.mockRestore();
  }
});

test("useMinute holds the time to the minute and moves it once, when the minute turns", () => {
  let clock = 125_000;
  const armed: { ms: number; run: () => void; live: boolean }[] = [];
  const timers: Timers = {
    now: () => clock,
    after: (ms, run) => {
      const timer = { ms, run, live: true };
      armed.push(timer);
      return () => {
        timer.live = false;
      };
    },
  };
  const seen: number[] = [];
  const view = mount(() => {
    seen.push(useMinute(timers));
    return null;
  }, {});
  view.flush();
  // Two minutes in and five seconds: the clock reads the minute's start, and one timer waits for the next minute.
  expect(seen.at(-1)).toBe(120_000);
  expect(armed.map((timer) => timer.ms)).toEqual([55_000]);
  const drawn = seen.length;
  // Time passes inside the minute: nothing is drawn again.
  clock = 150_000;
  view.flush();
  expect(seen).toHaveLength(drawn);
  // The minute turns: one draw with the new minute, and the next timer is armed from the clock.
  clock = 180_000;
  armed[0]?.run();
  view.flush();
  expect(seen.at(-1)).toBe(180_000);
  expect(armed.at(-1)?.ms).toBe(60_000);
  view.unmount();
  expect(armed.at(-1)?.live).toBe(false);
});
