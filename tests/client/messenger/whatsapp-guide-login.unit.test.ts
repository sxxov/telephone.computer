import { expect, test } from "bun:test";
import type { PairingCodeDisplay } from "../../../packages/client/messenger/src/features/connections/whatsapp-login";
import {
  base,
  fakeDisplay,
  loginWith,
  scriptedRuntime,
  withoutWindow,
} from "./whatsapp-login.support";

// The login opens the guide window as the attempt begins (DR-04): before the
// code exists, ahead of every connector call, and it follows the window until
// the attempt ends.

const code = "K7Q2-9XMB";
const phone = { ...base, status: "phone_number_required" } as const;
const ready = {
  ...base,
  status: "pairing_code_ready",
  pairingCode: code,
} as const;
const linked = { ...base, status: "linked", accountId: "account-a" } as const;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("the guide opens as the attempt starts, without waiting for the connector and long before a code", async () => {
  const { display, calls } = fakeDisplay({
    presentation: "picture_in_picture",
  });
  const { runtime } = scriptedRuntime([phone]);
  // The connector never opens: the guide must not depend on it.
  runtime.open = () => new Promise<never>(() => undefined);
  const { login } = loginWith(runtime, undefined, display);
  void login.start();
  await settle();
  expect(calls).toEqual([{ call: "start" }]);
  // No code yet, and the page already has a window to point to, at the first step.
  expect(login.getState()).toMatchObject({
    pairingCode: "",
    presentation: "picture_in_picture",
    guide: { open: true, step: 1 },
  });
});

test("without a window the guide stays closed: the Live Activity shows the code, the page carries the steps", async () => {
  for (const presentation of [
    "live_activity",
    "notification",
    "none",
  ] as const) {
    const { display } = fakeDisplay({ presentation });
    const { runtime } = scriptedRuntime([phone], null, { hold: true });
    const { login } = loginWith(runtime, undefined, display);
    void login.start();
    await settle();
    expect(login.getState().guide).toEqual({ open: false, step: 1 });
    expect(login.getState().presentation).toBe(presentation);
    await login.cancel();
  }
});

test("Back and Next in the window reach the page, and a window the person closes stops being pointed to", async () => {
  const { display, emit } = fakeDisplay({ presentation: "picture_in_picture" });
  const { runtime } = scriptedRuntime([phone], null, { hold: true });
  const { login } = loginWith(runtime, undefined, display);
  void login.start();
  await settle();
  emit({ step: 3, open: true, result: null });
  expect(login.getState().guide).toEqual({ open: true, step: 3 });
  emit({ step: 2, open: true, result: null });
  expect(login.getState().guide).toEqual({ open: true, step: 2 });
  emit({ step: 2, open: false, result: null });
  expect(login.getState().guide).toEqual({ open: false, step: 2 });
  await login.cancel();
});

test("Continue in WhatsApp moves the window on from step 1 once WhatsApp has opened, and not when it has not", async () => {
  const { display, emit } = fakeDisplay({ presentation: "picture_in_picture" });
  const { runtime } = scriptedRuntime([phone, ready], null, { hold: true });
  const { login } = loginWith(runtime, undefined, display);
  void login.start();
  await settle();
  await login.openWhatsApp();
  expect(login.getState().guide).toEqual({ open: true, step: 2 });
  // A second tap does not push a person who is further on back or on.
  emit({ step: 4, open: true, result: null });
  await login.openWhatsApp();
  expect(login.getState().guide.step).toBe(4);
  await login.cancel();

  const missing = fakeDisplay({
    presentation: "picture_in_picture",
    opened: false,
  });
  const second = scriptedRuntime([phone], null, { hold: true });
  const absent = loginWith(second.runtime, undefined, missing.display);
  void absent.login.start();
  await settle();
  await absent.login.openWhatsApp();
  expect(absent.login.getState()).toMatchObject({
    guide: { open: true, step: 1 },
    message: "WhatsApp is not installed on this phone",
  });
  await absent.login.cancel();
});

test("the window is ended with how the attempt ended, and its reports are no longer heard", async () => {
  for (const [steps, reason] of [
    [[phone, ready, linked], "linked"],
    [[phone, { ...base, status: "failed", code: "rate_limited" }], "failed"],
  ] as const) {
    const { display, calls, emit, listening } = fakeDisplay({
      presentation: "picture_in_picture",
    });
    const { runtime } = scriptedRuntime(steps);
    const { login } = loginWith(runtime, undefined, display);
    await login.start();
    login.setPhoneNumber("+60123456789");
    await login.submitPhone();
    await settle();
    expect(calls.at(-1)).toEqual({ call: "end", reason });
    expect(login.getState().guide).toEqual({ open: false, step: 1 });
    expect(listening()).toBe(0);
    emit({ step: 5, open: true, result: null });
    expect(login.getState().guide).toEqual({ open: false, step: 1 });
  }
});

test("leaving the page before the attempt has opened closes the window, and the start still under way gives up", async () => {
  const { display, calls, listening } = fakeDisplay({
    presentation: "picture_in_picture",
  });
  const { runtime, calls: connector } = scriptedRuntime([phone]);
  let release: () => void = () => undefined;
  const open = runtime.open;
  runtime.open = async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return open();
  };
  const { login } = loginWith(runtime, undefined, display);
  const starting = login.start();
  await settle();
  await login.cancel();
  expect(calls).toEqual([
    { call: "start" },
    { call: "end", reason: "cancelled" },
  ]);
  expect(login.getState()).toMatchObject({
    outcome: "cancelled",
    guide: { open: false, step: 1 },
  });
  expect(listening()).toBe(0);
  // The connector opens late: the attempt it began is cancelled at once.
  release();
  await starting;
  await settle();
  expect(connector).toEqual(["start", "cancel"]);
  expect(login.getState().active).toBe(false);
});

test("an attempt that cannot start ends the window with it", async () => {
  const { display, calls } = fakeDisplay({
    presentation: "picture_in_picture",
  });
  const { runtime } = scriptedRuntime([]);
  runtime.start = async () => {
    throw new Error("native start failed");
  };
  const { login, reported } = loginWith(runtime, undefined, display);
  await login.start();
  await settle();
  expect(calls).toEqual([{ call: "start" }, { call: "end", reason: "failed" }]);
  expect(login.getState()).toMatchObject({
    guide: { open: false, step: 1 },
    message: "WhatsApp pairing could not start",
  });
  expect(reported).toHaveLength(1);
});

test("the answer of a guide start for an attempt that is gone neither says where the code is nor opens the page's pointer", async () => {
  let answer: (
    value: r<{ presentation: "picture_in_picture" }>,
  ) => void = () => {};
  const display: PairingCodeDisplay = {
    ...withoutWindow,
    watch: () => ({ remove: () => undefined }),
    start: () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
    show: async () => ({ presentation: "picture_in_picture" }),
    end: async () => ({ ended: true }),
    openWhatsApp: async () => ({ opened: true }),
  };
  const { runtime } = scriptedRuntime([phone], null, { hold: true });
  const { login } = loginWith(runtime, undefined, display);
  void login.start();
  await settle();
  await login.cancel();
  answer({ presentation: "picture_in_picture" });
  await settle();
  expect(login.getState()).toMatchObject({
    presentation: null,
    guide: { open: false, step: 1 },
  });
});

test("a guide that cannot open is reported and the attempt goes on without it", async () => {
  const failure = new Error("native guide failed");
  const { display } = fakeDisplay({ presentation: "picture_in_picture" });
  const failing: PairingCodeDisplay = {
    ...display,
    start: async () => {
      throw failure;
    },
  };
  const { runtime } = scriptedRuntime([phone, ready, linked]);
  const { login, reported } = loginWith(runtime, undefined, failing);
  await login.start();
  login.setPhoneNumber("+60123456789");
  await login.submitPhone();
  expect(login.getState().outcome).toBe("linked");
  expect(reported).toEqual([failure]);
  for (const error of reported) expect(String(error)).not.toContain(code);
});
