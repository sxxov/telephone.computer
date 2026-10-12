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

// A runtime whose login steps are answered one by one by the test.
function scriptedRuntime(steps: readonly (WhatsAppLoginStatus | Error)[]) {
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
    },
    cancel: async () => {
      calls.push("cancel");
    },
  };
  return { runtime, calls };
}

const base = { version: 1, attemptId: "attempt-a" } as const;

test("phone number, pairing code and link complete one attempt and refresh accounts", async () => {
  const { runtime, calls } = scriptedRuntime([
    { ...base, status: "phone_number_required" },
    { ...base, status: "pairing_code_ready", pairingCode: "ABCD-EFGH" },
    { ...base, status: "linked", accountId: "account-a" },
  ]);
  let linked = 0;
  const login = new WhatsAppLogin(runtime, () => linked++);
  const seen: WhatsAppLoginState[] = [];
  login.subscribe(() => seen.push(login.getState()));
  await login.start();
  expect(login.getState()).toMatchObject({
    active: true,
    phoneRequired: true,
    busy: false,
  });
  await login.submitPhone(" +60123456789 ");
  expect(
    seen.some(
      (state: r<WhatsAppLoginState>) => state.pairingCode === "ABCD-EFGH",
    ),
  ).toBe(true);
  expect(login.getState()).toEqual({
    active: false,
    busy: false,
    phoneRequired: false,
    pairingCode: "",
    message: "WhatsApp account linked",
  });
  expect(linked).toBe(1);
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
  const login = new WhatsAppLogin(runtime, () => undefined);
  await login.start();
  expect(login.getState()).toMatchObject({
    active: false,
    message: "WhatsApp pairing failed: source_timeout",
  });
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
  const login = new WhatsAppLogin(pending, () => undefined);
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
});
