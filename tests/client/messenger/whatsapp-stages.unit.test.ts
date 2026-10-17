import { expect, test } from "bun:test";
import type {
  LocalConnection,
  WhatsAppLoginStatus,
} from "@common/contracts/connector";
import { WHATSAPP_PAIRING_CODE_DISPLAY_MS } from "@common/contracts/limits";
import { COUNTRIES } from "../../../packages/client/messenger/src/features/connections/countries";
import {
  codeView,
  countdownText,
  e164,
  initialStage,
  reduceStage,
  requestWhatsAppCode,
  type StageAction,
  type StageState,
} from "../../../packages/client/messenger/src/features/connections/whatsapp-stages";
import type {
  WhatsAppLogin,
  WhatsAppLoginRuntime,
  WhatsAppLoginState,
} from "../../../packages/client/messenger/src/features/connections/whatsapp-login";
import {
  base,
  connection,
  fakeClock,
  fakeDisplay,
  loginWith,
} from "./whatsapp-login.support";

// Linking WhatsApp in stages (UI-08): the stage machine, what the code screen
// shows, and the whole path from the number to a linked account, over the real
// login with a scripted connector and a recording platform display.

const MALAYSIA = COUNTRIES[0]!;
const SINGAPORE = COUNTRIES.find((country) => country.region === "SG")!;
const NUMBER = "+60123456789";

function run(
  state: r<StageState>,
  ...actions: readonly r<StageAction>[]
): StageState {
  return actions.reduce<StageState>(reduceStage, { ...state });
}

test("a national number becomes the E.164 number WhatsApp wants: digits after the code, without the trunk 0", () => {
  expect(e164(MALAYSIA, "123456789")).toBe(NUMBER);
  expect(e164(MALAYSIA, "0123456789")).toBe(NUMBER);
  expect(e164(SINGAPORE, "81234567")).toBe("+6581234567");
  expect(e164(MALAYSIA, "")).toBeNull();
  expect(e164(MALAYSIA, "12")).toBeNull();
  expect(e164(MALAYSIA, "1".repeat(14))).toBeNull();
});

test("Continue waits for a plausible number, and what is typed keeps digits only", () => {
  let state = run(initialStage, { type: "continue" });
  expect(state.stage).toBe("number");
  state = run(state, { type: "typed", text: "12-345 6789 ext" });
  expect(state.national).toBe("123456789");
  expect(
    run(state, { type: "typed", text: "7".repeat(30) }).national,
  ).toHaveLength(15);
  state = run(state, { type: "continue" });
  expect(state.stage).toBe("before");
  expect(
    run(initialStage, { type: "typed", text: "12" }, { type: "continue" })
      .stage,
  ).toBe("number");
});

test("the stages go number, before you switch, code; back steps one stage and ends a request", () => {
  let state = run(
    initialStage,
    { type: "country", country: SINGAPORE },
    { type: "typed", text: "81234567" },
    { type: "continue" },
  );
  expect(state).toMatchObject({ stage: "before", country: SINGAPORE });
  // Nothing is requested before the steps have been read.
  expect(run(initialStage, { type: "request" }).stage).toBe("number");
  state = run(state, { type: "request" });
  expect(state).toMatchObject({ stage: "code", requesting: true });
  state = run(state, { type: "settled" });
  expect(state.requesting).toBe(false);
  // A new code asks again from the code stage.
  expect(run(state, { type: "request" })).toMatchObject({
    stage: "code",
    requesting: true,
  });
  state = run(state, { type: "back" });
  expect(state.stage).toBe("before");
  expect(run(state, { type: "back" }).stage).toBe("number");
  expect(run(initialStage, { type: "back" }).stage).toBe("number");
});

const idle: WhatsAppLoginState = {
  active: false,
  busy: false,
  phoneRequired: false,
  phoneNumber: "",
  pairingCode: "",
  codeExpiresAt: null,
  presentation: null,
  outcome: null,
  message: "",
};
const NOW = 1_000_000;

test("the code screen shows the request, then the code with its countdown, then expiry once the countdown is over", () => {
  expect(codeView({ ...idle, busy: true }, false, NOW)).toEqual({
    kind: "requesting",
  });
  expect(codeView(idle, true, NOW)).toEqual({ kind: "requesting" });
  const shown = {
    ...idle,
    active: true,
    pairingCode: "K7Q2-9XMB",
    codeExpiresAt: NOW + 161_000,
  };
  expect(codeView(shown, false, NOW)).toEqual({
    kind: "waiting",
    code: "K7Q2-9XMB",
    remainingMs: 161_000,
    note: null,
    presentation: null,
  });
  // The source may still hold the login open; the countdown on screen is over.
  expect(codeView(shown, false, NOW + 161_000)).toEqual({ kind: "expired" });
  expect(codeView(shown, true, NOW + 200_000)).toEqual({ kind: "expired" });
  // When WhatsApp could not be opened, the code stays and the screen says so.
  expect(
    codeView(
      { ...shown, message: "WhatsApp is not installed on this phone" },
      false,
      NOW,
    ),
  ).toMatchObject({
    kind: "waiting",
    note: "WhatsApp is not installed on this phone",
  });
  expect(
    codeView({ ...shown, message: "WhatsApp could not be opened" }, false, NOW),
  ).toMatchObject({ note: "WhatsApp could not be opened" });
  expect(countdownText(161_000)).toBe("Expires in 2:41");
  expect(countdownText(59_001)).toBe("Expires in 1:00");
  expect(countdownText(5_000)).toBe("Expires in 0:05");
  expect(countdownText(-3_000)).toBe("Expires in 0:00");
});

test("how the attempt ended wins over everything: linked, expired, and failures in words", () => {
  const ended = (
    outcome: WhatsAppLoginState["outcome"],
    message: string,
  ): WhatsAppLoginState => ({
    ...idle,
    outcome,
    message,
    pairingCode: "",
  });
  expect(
    codeView(ended("linked", "WhatsApp account linked"), true, NOW),
  ).toEqual({
    kind: "linked",
  });
  expect(codeView(ended("expired", "x"), true, NOW)).toEqual({
    kind: "expired",
  });
  const failed = (code: string) =>
    codeView(ended("failed", `WhatsApp pairing failed: ${code}`), false, NOW);
  expect(failed("rate_limited")).toEqual({
    kind: "failed",
    message: "WhatsApp says there were too many attempts. Try again later.",
    code: "rate_limited",
  });
  expect(failed("invalid_phone_number")).toMatchObject({ kind: "failed" });
  expect(
    (failed("invalid_phone_number") as { message: string }).message,
  ).toContain("check it");
  // A message that is not a connector failure is kept as it is.
  expect(
    codeView(ended("failed", "WhatsApp pairing failed"), false, NOW),
  ).toEqual({
    kind: "failed",
    message: "WhatsApp pairing failed",
    code: null,
  });
  expect(
    codeView(ended("cancelled", "WhatsApp pairing cancelled"), false, NOW),
  ).toEqual({
    kind: "failed",
    message: "WhatsApp pairing cancelled",
    code: null,
  });
  expect(codeView(idle, false, NOW)).toEqual({
    kind: "failed",
    message: "WhatsApp pairing could not start",
    code: null,
  });
});

/**
 * A connector whose login steps the test answers one at a time, so the screen
 * can be read between them; every call is recorded.
 */
function gatedRuntime() {
  const calls: string[] = [];
  const waiting: ((step: r<WhatsAppLoginStatus>) => void)[] = [];
  let attempts = 0;
  const runtime: WhatsAppLoginRuntime = {
    open: async (): Promise<LocalConnection> => connection,
    start: async () => {
      calls.push("start");
      attempts += 1;
      return { attemptId: `attempt-${String(attempts)}` };
    },
    next: () =>
      new Promise<WhatsAppLoginStatus>((resolve) => {
        // The test's statuses are never changed after they are answered.
        waiting.push((step) => resolve(step as WhatsAppLoginStatus));
      }),
    submitPhone: async (_connection, _attemptId, phoneNumber) => {
      calls.push(`phone ${phoneNumber}`);
    },
    cancel: async () => {
      calls.push("cancel");
    },
  };
  return {
    runtime,
    calls,
    /** Lets the step a cancelled attempt still waits on end, as the connector does when it is cancelled. */
    async release() {
      await this.answer({
        ...base,
        status: "failed",
        code: "source_disconnected",
      });
    },
    /** Answers the login's pending step, once the login is waiting on it. */
    async answer(step: r<WhatsAppLoginStatus>) {
      for (let turn = 0; waiting.length === 0 && turn < 50; turn++)
        await Bun.sleep(0);
      const pending = waiting.shift();
      if (pending === undefined) throw new Error("the login asked for no step");
      pending(step);
      await Bun.sleep(0);
    },
  };
}

const status = (rest: object): WhatsAppLoginStatus =>
  ({ ...base, ...rest }) as WhatsAppLoginStatus;

function codeScreen(
  login: r<Pick<WhatsAppLogin, "getState">>,
  clock: r<{ now: () => number }>,
) {
  return codeView(login.getState(), false, clock.now());
}

test("number, code, waiting, linked: the screen follows the login, the code is on the platform display, and linking refreshes the accounts", async () => {
  const gate = gatedRuntime();
  const clock = fakeClock();
  const { display, calls: displayCalls } = fakeDisplay();
  let linked = 0;
  const { login, reported } = loginWith(
    gate.runtime,
    () => linked++,
    display,
    clock,
  );
  const request = requestWhatsAppCode(login, NUMBER);
  expect(login.getState().busy).toBe(true);
  await gate.answer(status({ status: "phone_number_required" }));
  expect(gate.calls).toEqual(["start", `phone ${NUMBER}`]);
  expect(codeView(login.getState(), true, clock.now())).toEqual({
    kind: "requesting",
  });
  await gate.answer(
    status({ status: "pairing_code_ready", pairingCode: "K7Q2-9XMB" }),
  );
  expect(codeScreen(login, clock)).toEqual({
    kind: "waiting",
    code: "K7Q2-9XMB",
    remainingMs: WHATSAPP_PAIRING_CODE_DISPLAY_MS,
    note: null,
    // The platform said a Live Activity shows the code.
    presentation: "live_activity",
  });
  clock.advance(19_000);
  expect(codeScreen(login, clock)).toMatchObject({
    kind: "waiting",
    remainingMs: WHATSAPP_PAIRING_CODE_DISPLAY_MS - 19_000,
  });
  // The Live Activity or the window got the code, with the same bound.
  expect(displayCalls).toEqual([
    {
      call: "show",
      code: "K7Q2-9XMB",
      expiresAt: 3_600_000 + WHATSAPP_PAIRING_CODE_DISPLAY_MS,
    },
  ]);
  await gate.answer(status({ status: "linked", accountId: "account-a" }));
  await request;
  expect(codeScreen(login, clock)).toEqual({ kind: "linked" });
  expect(linked).toBe(1);
  expect(displayCalls.at(-1)).toEqual({ call: "end", reason: "linked" });
  expect(reported).toEqual([]);
});

test("asking twice does not open a second attempt or send the number again", async () => {
  const gate = gatedRuntime();
  const { login } = loginWith(gate.runtime);
  const first = requestWhatsAppCode(login, NUMBER);
  await gate.answer(status({ status: "phone_number_required" }));
  await gate.answer(
    status({ status: "pairing_code_ready", pairingCode: "K7Q2-9XMB" }),
  );
  await requestWhatsAppCode(login, NUMBER);
  expect(gate.calls).toEqual(["start", `phone ${NUMBER}`]);
  await login.cancel();
  await gate.release();
  await first;
});

test("a source timeout ends the attempt as expired and ends the display; a new code is a new attempt with the same number", async () => {
  const gate = gatedRuntime();
  const clock = fakeClock();
  const { display, calls: displayCalls } = fakeDisplay();
  const { login } = loginWith(gate.runtime, () => {}, display, clock);
  const first = requestWhatsAppCode(login, NUMBER);
  await gate.answer(status({ status: "phone_number_required" }));
  await gate.answer(
    status({ status: "pairing_code_ready", pairingCode: "K7Q2-9XMB" }),
  );
  await gate.answer(status({ status: "failed", code: "source_timeout" }));
  await first;
  expect(codeScreen(login, clock)).toEqual({ kind: "expired" });
  expect(displayCalls.at(-1)).toEqual({ call: "end", reason: "expired" });

  const second = requestWhatsAppCode(login, NUMBER);
  await gate.answer(status({ status: "phone_number_required" }));
  await gate.answer(
    status({ status: "pairing_code_ready", pairingCode: "ABCD-EFGH" }),
  );
  expect(codeScreen(login, clock)).toMatchObject({
    kind: "waiting",
    code: "ABCD-EFGH",
  });
  expect(gate.calls).toEqual([
    "start",
    `phone ${NUMBER}`,
    "start",
    `phone ${NUMBER}`,
  ]);
  const shows = displayCalls.filter((call) => call.call === "show");
  expect(shows).toHaveLength(2);
  await login.cancel();
  await gate.release();
  await second;
});

test("Get a new code while a code is shown ends that attempt first, so the old code leaves the display", async () => {
  const gate = gatedRuntime();
  const { display, calls: displayCalls } = fakeDisplay();
  const { login } = loginWith(gate.runtime, () => {}, display);
  const first = requestWhatsAppCode(login, NUMBER);
  await gate.answer(status({ status: "phone_number_required" }));
  await gate.answer(
    status({ status: "pairing_code_ready", pairingCode: "K7Q2-9XMB" }),
  );
  await login.cancel();
  await gate.release();
  await first;
  expect(login.getState().outcome).toBe("cancelled");
  const again = requestWhatsAppCode(login, NUMBER);
  expect(login.getState().outcome).toBeNull();
  await gate.answer(status({ status: "phone_number_required" }));
  await gate.answer(
    status({ status: "pairing_code_ready", pairingCode: "ABCD-EFGH" }),
  );
  expect(displayCalls.map((call) => call.call)).toEqual([
    "show",
    "end",
    "show",
  ]);
  expect(gate.calls).toEqual([
    "start",
    `phone ${NUMBER}`,
    "cancel",
    "start",
    `phone ${NUMBER}`,
  ]);
  await login.cancel();
  await gate.release();
  await again;
});

test("a number the connector will not take shows why, and the attempt is still there to cancel", async () => {
  const gate = gatedRuntime();
  gate.runtime.submitPhone = async () => {
    throw new Error("stale or foreign WhatsApp login attempt");
  };
  const { login, reported } = loginWith(gate.runtime);
  const request = requestWhatsAppCode(login, NUMBER);
  await gate.answer(status({ status: "phone_number_required" }));
  await request;
  expect(codeView(login.getState(), false, 0)).toEqual({
    kind: "failed",
    message:
      "WhatsApp pairing is no longer waiting for a number. Cancel and start again",
    code: null,
  });
  expect(reported).toHaveLength(1);
  expect(login.getState().active).toBe(true);
});

test("a connector that cannot open ends the request with a reason on screen", async () => {
  const gate = gatedRuntime();
  gate.runtime.open = async () => {
    throw new Error("connector would not open");
  };
  const { login, reported } = loginWith(gate.runtime);
  await requestWhatsAppCode(login, NUMBER);
  expect(codeView(login.getState(), false, 0)).toEqual({
    kind: "failed",
    message: "WhatsApp pairing could not start",
    code: null,
  });
  expect(reported).toHaveLength(1);
});
