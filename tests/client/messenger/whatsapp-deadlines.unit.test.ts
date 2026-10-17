import { expect, test } from "bun:test";
import type {
  LocalConnection,
  WhatsAppLoginStatus,
} from "@common/contracts/connector";
import { WHATSAPP_PAIRING_CODE_DISPLAY_MS } from "@common/contracts/limits";
import {
  PAIRING_CODE_REQUEST_BUDGET_MS,
  PAIRING_PREPARE_BUDGET_MS,
  PAIRING_START_BUDGET_MS,
} from "../../../packages/client/messenger/src/limits";
import type { WhatsAppLoginRuntime } from "../../../packages/client/messenger/src/features/connections/whatsapp-login";
import {
  codeView,
  requestWhatsAppCode,
} from "../../../packages/client/messenger/src/features/connections/whatsapp-stages";
import {
  base,
  connection,
  fakeDisplay,
  loginWith,
} from "./whatsapp-login.support";
import { fakeTimers } from "./timers.support";

// Every wait of the WhatsApp phone login has a deadline (C131), checked on
// timers the test moves by hand: a step the native side does not answer, a
// code whose countdown reaches zero, and the refusal to pair again.

const NUMBER = "+60123456789";

const status = (rest: object): WhatsAppLoginStatus =>
  ({ ...base, ...rest }) as WhatsAppLoginStatus;

/** Lets the login's pending promises run. */
const settle = () => Bun.sleep(0);

/**
 * A connector whose steps answer from a script, one per call, and then never
 * answer; every call is recorded. `overrides` replace whole calls.
 */
function connectorWith(
  steps: readonly WhatsAppLoginStatus[],
  overrides: Partial<WhatsAppLoginRuntime> = {},
) {
  const calls: string[] = [];
  let asked = 0;
  let attempts = 0;
  const runtime: WhatsAppLoginRuntime = {
    open: async (): Promise<LocalConnection> => connection,
    start: async () => {
      attempts += 1;
      calls.push(`start ${String(attempts)}`);
      return {
        attemptId: attempts === 1 ? "attempt-a" : `attempt-${String(attempts)}`,
      };
    },
    next: () => {
      const step = steps[asked++];
      return step === undefined
        ? new Promise<WhatsAppLoginStatus>(() => undefined)
        : Promise.resolve(step);
    },
    submitPhone: async () => {
      calls.push("phone");
    },
    cancel: async (_connection, attemptId) => {
      calls.push(`cancel ${attemptId}`);
    },
    ...overrides,
  };
  return { runtime, calls };
}

test("a login the connector never prepares ends at its budget as no answer, and the connector is told to stop", async () => {
  const timers = fakeTimers();
  const { runtime, calls } = connectorWith([]);
  const { login, reported, stuck } = loginWith(
    runtime,
    undefined,
    undefined,
    timers,
  );
  void login.start();
  await settle();
  timers.advance(PAIRING_PREPARE_BUDGET_MS - 1);
  expect(login.getState()).toMatchObject({ active: true, outcome: null });
  timers.advance(1);
  await settle();
  expect(login.getState()).toMatchObject({
    active: false,
    busy: false,
    outcome: "failed",
    message: "WhatsApp pairing failed: source_no_answer",
  });
  expect(stuck).toEqual([
    {
      step: "whatsapp_prepare",
      code: "no_answer",
      durationMs: PAIRING_PREPARE_BUDGET_MS,
    },
  ]);
  expect(calls).toEqual(["start 1", "cancel attempt-a"]);
  expect(timers.pending()).toBe(0);
  expect(reported).toEqual([]);
  // The screen says what happened and what to do.
  const view = codeView(login.getState(), false, timers.now());
  expect(view).toMatchObject({ kind: "failed", code: "source_no_answer" });
  expect((view as { message: string }).message).toContain("did not answer");
});

test("a connector that never opens or starts ends the request at its budget, and a late start is cancelled", async () => {
  const timers = fakeTimers();
  let openIt: () => void = () => undefined;
  const { runtime, calls } = connectorWith([], {
    open: () =>
      new Promise<LocalConnection>((resolve) => {
        openIt = () => resolve(connection);
      }),
  });
  const { login, stuck } = loginWith(runtime, undefined, undefined, timers);
  void login.start();
  await settle();
  expect(login.getState().busy).toBe(true);
  timers.advance(PAIRING_START_BUDGET_MS);
  await settle();
  expect(login.getState()).toMatchObject({
    busy: false,
    outcome: "failed",
    message: "WhatsApp pairing failed: source_no_answer",
  });
  expect(stuck).toEqual([
    {
      step: "whatsapp_start",
      code: "no_answer",
      durationMs: PAIRING_START_BUDGET_MS,
    },
  ]);
  // The connector opens after all: nobody wants its attempt any more.
  openIt();
  await settle();
  expect(calls).toEqual(["start 1", "cancel attempt-a"]);
  expect(login.getState()).toMatchObject({ active: false, outcome: "failed" });
});

test("a code the connector never answers for ends at its budget; asking again is a new attempt", async () => {
  const timers = fakeTimers();
  const { runtime, calls } = connectorWith([
    status({ status: "phone_number_required" }),
  ]);
  const { login, stuck } = loginWith(runtime, undefined, undefined, timers);
  void requestWhatsAppCode(login, NUMBER);
  await settle();
  expect(calls).toEqual(["start 1", "phone"]);
  timers.advance(PAIRING_CODE_REQUEST_BUDGET_MS - 1);
  expect(login.getState().outcome).toBeNull();
  timers.advance(1);
  await settle();
  expect(login.getState()).toMatchObject({
    active: false,
    outcome: "failed",
    message: "WhatsApp pairing failed: source_no_answer",
  });
  expect(stuck).toEqual([
    {
      step: "whatsapp_code_request",
      code: "no_answer",
      durationMs: PAIRING_CODE_REQUEST_BUDGET_MS,
    },
  ]);
  expect(calls).toEqual(["start 1", "phone", "cancel attempt-a"]);
  // A new code is a fresh attempt on a clean state.
  void requestWhatsAppCode(login, NUMBER);
  await settle();
  expect(login.getState()).toMatchObject({ active: true, outcome: null });
  expect(calls.slice(3)).toEqual(["start 2"]);
});

test("the countdown reaching zero ends the attempt as expired, ends the display, and a late link is ignored", async () => {
  const timers = fakeTimers();
  const { display, calls: displayCalls } = fakeDisplay();
  let linkIt: () => void = () => undefined;
  const { runtime, calls } = connectorWith(
    [
      status({ status: "phone_number_required" }),
      status({ status: "pairing_code_ready", pairingCode: "K7Q2-9XMB" }),
    ],
    {
      next: (() => {
        let asked = 0;
        return () => {
          asked += 1;
          if (asked === 1)
            return Promise.resolve(status({ status: "phone_number_required" }));
          if (asked === 2)
            return Promise.resolve(
              status({
                status: "pairing_code_ready",
                pairingCode: "K7Q2-9XMB",
              }),
            );
          return new Promise<WhatsAppLoginStatus>((resolve) => {
            linkIt = () =>
              resolve(status({ status: "linked", accountId: "account-a" }));
          });
        };
      })(),
    },
  );
  let linked = 0;
  const { login, stuck } = loginWith(runtime, () => linked++, display, timers);
  void requestWhatsAppCode(login, NUMBER);
  await settle();
  expect(login.getState().pairingCode).toBe("K7Q2-9XMB");
  timers.advance(WHATSAPP_PAIRING_CODE_DISPLAY_MS - 1);
  expect(codeView(login.getState(), false, timers.now())).toMatchObject({
    kind: "waiting",
  });
  timers.advance(1);
  await settle();
  expect(login.getState()).toMatchObject({
    active: false,
    pairingCode: "",
    outcome: "expired",
  });
  expect(codeView(login.getState(), false, timers.now())).toEqual({
    kind: "expired",
  });
  expect(displayCalls.at(-1)).toEqual({ call: "end", reason: "expired" });
  expect(calls.at(-1)).toBe("cancel attempt-a");
  expect(stuck).toEqual([
    {
      step: "whatsapp_link",
      code: "code_expired",
      durationMs: WHATSAPP_PAIRING_CODE_DISPLAY_MS,
    },
  ]);
  // The link that arrives after the code ran out changes nothing.
  linkIt();
  await settle();
  expect(linked).toBe(0);
  expect(login.getState().outcome).toBe("expired");
});

test("a code entered in time links, and leaves no timer behind", async () => {
  const timers = fakeTimers();
  const { runtime } = connectorWith([
    status({ status: "phone_number_required" }),
    status({ status: "pairing_code_ready", pairingCode: "K7Q2-9XMB" }),
    status({ status: "linked", accountId: "account-a" }),
  ]);
  let linked = 0;
  const { login, stuck } = loginWith(
    runtime,
    () => linked++,
    undefined,
    timers,
  );
  await requestWhatsAppCode(login, NUMBER);
  expect(login.getState().outcome).toBe("linked");
  expect(linked).toBe(1);
  expect(timers.pending()).toBe(0);
  expect(stuck).toEqual([]);
});

test("a connector that says a step ran out of time is reported as stuck from its side too", async () => {
  const timers = fakeTimers();
  let fail: () => void = () => undefined;
  let asked = 0;
  const noAnswer = connectorWith([], {
    next: () => {
      asked += 1;
      if (asked === 1)
        return Promise.resolve(status({ status: "phone_number_required" }));
      // The connector answers after twenty seconds of the wait.
      return new Promise<WhatsAppLoginStatus>((resolve) => {
        fail = () =>
          resolve(status({ status: "failed", code: "source_no_answer" }));
      });
    },
  });
  const first = loginWith(noAnswer.runtime, undefined, undefined, timers);
  void requestWhatsAppCode(first.login, NUMBER);
  await settle();
  timers.advance(20_000);
  fail();
  await settle();
  expect(first.login.getState()).toMatchObject({
    outcome: "failed",
    message: "WhatsApp pairing failed: source_no_answer",
  });
  expect(first.stuck).toEqual([
    { step: "whatsapp_code_request", code: "no_answer", durationMs: 20_000 },
  ]);
  expect(timers.pending()).toBe(0);
  const expired = connectorWith([
    status({ status: "phone_number_required" }),
    status({ status: "pairing_code_ready", pairingCode: "K7Q2-9XMB" }),
    status({ status: "failed", code: "source_timeout" }),
  ]);
  const second = loginWith(expired.runtime, undefined, undefined, fakeTimers());
  await requestWhatsAppCode(second.login, NUMBER);
  expect(second.login.getState().outcome).toBe("expired");
  expect(second.stuck.map((report) => [report.step, report.code])).toEqual([
    ["whatsapp_link", "code_expired"],
  ]);
});

test("pairing over an account that is still on the phone says to unlink first, and is not an error", async () => {
  const timers = fakeTimers();
  const { runtime } = connectorWith([], {
    start: async () => {
      throw new Error(
        "Call to function 'ConnectorRuntime.startWhatsAppPhoneLogin' has been rejected. Caused by: WhatsApp account relinking requires review",
      );
    },
  });
  const { login, reported, stuck } = loginWith(
    runtime,
    undefined,
    undefined,
    timers,
  );
  await requestWhatsAppCode(login, NUMBER);
  expect(login.getState()).toMatchObject({
    active: false,
    busy: false,
    outcome: "failed",
    message: "WhatsApp pairing failed: relink_requires_unlink",
  });
  const view = codeView(login.getState(), false, timers.now());
  expect(view).toEqual({
    kind: "failed",
    message: "Unlink WhatsApp first, then link it again.",
    code: "relink_requires_unlink",
  });
  expect(reported).toEqual([]);
  expect(stuck).toEqual([]);
  expect(timers.pending()).toBe(0);
});

test("any other failure to start is still reported and still says it could not start", async () => {
  const timers = fakeTimers();
  const { runtime } = connectorWith([], {
    start: async () => {
      throw new Error("stale or foreign WhatsApp connector handle");
    },
  });
  const { login, reported } = loginWith(runtime, undefined, undefined, timers);
  await requestWhatsAppCode(login, NUMBER);
  expect(reported).toHaveLength(1);
  expect(codeView(login.getState(), false, timers.now())).toEqual({
    kind: "failed",
    message: "WhatsApp pairing could not start",
    code: null,
  });
  expect(timers.pending()).toBe(0);
});
