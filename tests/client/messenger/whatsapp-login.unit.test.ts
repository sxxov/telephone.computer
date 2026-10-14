import { expect, test } from "bun:test";
import type {
  LocalConnection,
  WhatsAppLoginStatus,
} from "@common/contracts/connector";
import {
  WhatsAppLogin,
  type WhatsAppLoginRuntime,
  type WhatsAppLoginState,
} from "../../../packages/client/messenger/src/features/connections/whatsapp-login";

const connection: LocalConnection = {
  version: 1,
  network: "whatsapp",
  connectionId: "connection-a",
  generation: "generation-a",
};

// A runtime whose login steps are answered one by one by the test; a
// `refusal` makes the native phone submission fail with it.
function scriptedRuntime(
  steps: readonly (WhatsAppLoginStatus | Error)[],
  refusal: Error | null = null,
) {
  const calls: string[] = [];
  let next = 0;
  const runtime: WhatsAppLoginRuntime = {
    open: async () => connection,
    start: async () => {
      calls.push("start");
      return { attemptId: "attempt-a" };
    },
    next: async () => {
      calls.push("next");
      const step = steps[next++];
      if (step === undefined) throw new Error("No scripted step");
      if (step instanceof Error) throw step;
      return step;
    },
    submitPhone: async (
      _connection: r<LocalConnection>,
      _attemptId: string,
      phoneNumber: string,
    ) => {
      calls.push(`phone ${phoneNumber}`);
      if (refusal !== null) throw refusal;
    },
    cancel: async () => {
      calls.push("cancel");
    },
  };
  return { runtime, calls };
}

const base = { version: 1, attemptId: "attempt-a" } as const;

/** A login whose unexpected errors the test collects. */
function loginWith(runtime: r<WhatsAppLoginRuntime>, onLinked = () => {}) {
  const reported: unknown[] = [];
  const login = new WhatsAppLogin(runtime, onLinked, (error: unknown) =>
    reported.push(error),
  );
  return { login, reported };
}

test("phone number, pairing code and link complete one attempt and refresh accounts", async () => {
  const { runtime, calls } = scriptedRuntime([
    { ...base, status: "phone_number_required" },
    { ...base, status: "pairing_code_ready", pairingCode: "ABCD-EFGH" },
    { ...base, status: "linked", accountId: "account-a" },
  ]);
  let linked = 0;
  const { login, reported } = loginWith(runtime, () => linked++);
  const seen: WhatsAppLoginState[] = [];
  login.subscribe(() => seen.push(login.getState()));
  await login.start();
  expect(login.getState()).toMatchObject({
    active: true,
    phoneRequired: true,
    busy: false,
  });
  login.setPhoneNumber(" +60123456789 ");
  await login.submitPhone();
  expect(
    seen.some(
      (state: r<WhatsAppLoginState>) => state.pairingCode === "ABCD-EFGH",
    ),
  ).toBe(true);
  expect(login.getState()).toEqual({
    active: false,
    busy: false,
    phoneRequired: false,
    phoneNumber: "",
    pairingCode: "",
    message: "WhatsApp account linked",
  });
  expect(linked).toBe(1);
  expect(reported).toEqual([]);
  expect(calls).toEqual([
    "start",
    "next",
    "phone +60123456789",
    "next",
    "next",
  ]);
});

test("a failed step ends the attempt with its code", async () => {
  const { runtime } = scriptedRuntime([
    { ...base, status: "failed", code: "source_timeout" },
  ]);
  const { login } = loginWith(runtime);
  await login.start();
  expect(login.getState()).toMatchObject({
    active: false,
    message: "WhatsApp pairing failed: source_timeout",
  });
});

test("a tap submits the number typed last, before any screen has drawn it", async () => {
  const { runtime, calls } = scriptedRuntime([
    { ...base, status: "phone_number_required" },
    { ...base, status: "linked", accountId: "account-a" },
  ]);
  const { login, reported } = loginWith(runtime);
  await login.start();
  // The keystrokes and the tap arrive in one batch: no render in between.
  for (const typed of ["+6", "+60123", "+60123456789"])
    login.setPhoneNumber(typed);
  await login.submitPhone();
  expect(calls).toEqual(["start", "next", "phone +60123456789", "next"]);
  expect(reported).toEqual([]);
  // The attempt is over, so the field starts empty next time.
  expect(login.getState()).toMatchObject({
    message: "WhatsApp account linked",
    phoneNumber: "",
  });
});

test("an empty or malformed number is explained and never reaches the runtime", async () => {
  const { runtime, calls } = scriptedRuntime([
    { ...base, status: "phone_number_required" },
  ]);
  const { login, reported } = loginWith(runtime);
  await login.start();
  login.setPhoneNumber("   ");
  await login.submitPhone();
  expect(login.getState()).toMatchObject({
    active: true,
    busy: false,
    phoneRequired: true,
    message: "Enter your WhatsApp phone number",
  });
  for (const typed of ["60123456789", "+60 12-345 6789", "+0123456789"]) {
    login.setPhoneNumber(typed);
    await login.submitPhone();
    expect(login.getState()).toMatchObject({
      phoneRequired: true,
      message:
        "Enter the number as + and digits only, with the country code, for example +60123456789",
    });
  }
  expect(calls).toEqual(["start", "next"]);
  expect(reported).toEqual([]);
});

test("a number the runtime refuses is reported and explained, and the attempt stays open", async () => {
  const refusal = new Error("stale or foreign WhatsApp login attempt");
  const { runtime, calls } = scriptedRuntime(
    [{ ...base, status: "phone_number_required" }],
    refusal,
  );
  const { login, reported } = loginWith(runtime);
  await login.start();
  login.setPhoneNumber("+60123456789");
  await login.submitPhone();
  expect(login.getState()).toMatchObject({
    active: true,
    busy: false,
    phoneRequired: true,
    message:
      "WhatsApp pairing is no longer waiting for a number. Cancel and start again",
  });
  expect(reported).toEqual([refusal]);
  expect(calls).toEqual(["start", "next", "phone +60123456789"]);
  await login.cancel();
  expect(login.getState().message).toBe("WhatsApp pairing cancelled");
});

test("a login that cannot start or read its next step is reported", async () => {
  const stepError = new Error("native step failed");
  const { runtime } = scriptedRuntime([stepError]);
  const failedStep = loginWith(runtime);
  await failedStep.login.start();
  expect(failedStep.login.getState()).toMatchObject({
    active: false,
    message: "WhatsApp pairing failed",
  });
  expect(failedStep.reported).toEqual([stepError]);

  const openError = new Error("connector unavailable");
  const notStarted = loginWith({
    ...runtime,
    open: () => Promise.reject(openError),
  });
  await notStarted.login.start();
  expect(notStarted.login.getState().message).toBe(
    "WhatsApp pairing could not start",
  );
  expect(notStarted.reported).toEqual([openError]);
});

test("cancel ends the attempt at once and a late step is ignored", async () => {
  let release: (step: r<WhatsAppLoginStatus>) => void = () => undefined;
  const { runtime, calls } = scriptedRuntime([]);
  const pending: WhatsAppLoginRuntime = {
    ...runtime,
    next: () =>
      new Promise<WhatsAppLoginStatus>((resolve) => {
        release = (step: r<WhatsAppLoginStatus>) =>
          resolve(step as WhatsAppLoginStatus);
      }),
  };
  const { login, reported } = loginWith(pending);
  const started = login.start();
  await Promise.resolve();
  await Promise.resolve();
  await login.cancel();
  expect(login.getState()).toMatchObject({
    active: false,
    message: "WhatsApp pairing cancelled",
  });
  release({ ...base, status: "linked", accountId: "account-a" });
  await started;
  expect(login.getState().message).toBe("WhatsApp pairing cancelled");
  expect(calls).toEqual(["start", "cancel"]);
  expect(reported).toEqual([]);
});
