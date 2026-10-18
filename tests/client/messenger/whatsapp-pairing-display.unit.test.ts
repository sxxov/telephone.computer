import { expect, test } from "bun:test";
import { WHATSAPP_PAIRING_CODE_DISPLAY_MS } from "@common/contracts/limits";
import type { PairingCodeDisplay } from "../../../packages/client/messenger/src/features/connections/whatsapp-login";
import {
  base,
  fakeClock,
  fakeDisplay,
  loginWith,
  scriptedRuntime,
  withoutWindow,
} from "./whatsapp-login.support";

const code = "K7Q2-9XMB";
const reissued = "H3PD-4TRW";
const ready = {
  ...base,
  status: "pairing_code_ready",
  pairingCode: code,
} as const;
const phone = { ...base, status: "phone_number_required" } as const;
const linked = { ...base, status: "linked", accountId: "account-a" } as const;

/** Starts a login at the phone step and sends the number, so its code is shown. */
async function issueCode(login: ReturnType<typeof loginWith>["login"]) {
  await login.start();
  login.setPhoneNumber("+60123456789");
  await login.submitPhone();
}

test("issued then linked: the code is shown with its expiry, then ended as linked", async () => {
  const { display, calls } = fakeDisplay();
  const clock = fakeClock(1_000_000);
  const { runtime } = scriptedRuntime([phone, ready, linked]);
  const { login, reported } = loginWith(runtime, undefined, display, clock);
  await issueCode(login);
  expect(calls).toEqual([
    { call: "start" },
    {
      call: "show",
      code,
      expiresAt: 1_000_000 + WHATSAPP_PAIRING_CODE_DISPLAY_MS,
    },
    { call: "end", reason: "linked" },
  ]);
  expect(reported).toEqual([]);
});

test("a source timeout ends the display as expired; any other failure as failed", async () => {
  const cases = [
    ["source_timeout", "expired"],
    ["source_disconnected", "failed"],
    ["source_login_failed", "failed"],
  ] as const;
  for (const [failure, reason] of cases) {
    const { display, calls } = fakeDisplay();
    const { runtime } = scriptedRuntime([
      phone,
      ready,
      { ...base, status: "failed", code: failure },
    ]);
    const { login } = loginWith(runtime, undefined, display);
    await issueCode(login);
    expect(calls.map((call) => call.call)).toEqual(["start", "show", "end"]);
    expect(calls[2]).toEqual({ call: "end", reason });
  }
  // A native error while the code is on display also ends it.
  const { display, calls } = fakeDisplay();
  const { runtime } = scriptedRuntime([phone, ready, new Error("native step")]);
  const { login, reported } = loginWith(runtime, undefined, display);
  await issueCode(login);
  expect(calls[2]).toEqual({ call: "end", reason: "failed" });
  expect(reported).toHaveLength(1);
});

test("cancelling ends a shown code at once, and a code never shown is never ended", async () => {
  const shown = fakeDisplay();
  // The step after the code never arrives, so the attempt is still waiting.
  const { runtime } = scriptedRuntime([phone, ready], null, { hold: true });
  const { login } = loginWith(runtime, undefined, shown.display);
  void issueCode(login);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(shown.calls.map((call) => call.call)).toEqual(["start", "show"]);
  await login.cancel();
  expect(shown.calls[2]).toEqual({ call: "end", reason: "cancelled" });
  expect(shown.calls).toHaveLength(3);

  // Cancelled before any code: only the guide the page opened is ended.
  const idle = fakeDisplay();
  const early = scriptedRuntime([phone]);
  const second = loginWith(early.runtime, undefined, idle.display);
  await second.login.start();
  await second.login.cancel();
  expect(idle.calls).toEqual([
    { call: "start" },
    { call: "end", reason: "cancelled" },
  ]);
});

test("a re-issued code replaces the one shown with a new countdown; a repeated code does not", async () => {
  const { display, calls } = fakeDisplay();
  const clock = fakeClock(5_000_000);
  // Time passes in WhatsApp each time the login asks for a step.
  const { runtime } = scriptedRuntime(
    [phone, ready, ready, { ...ready, pairingCode: reissued }, linked],
    null,
    { beforeNext: () => clock.advance(20_000) },
  );
  const { login } = loginWith(runtime, undefined, display, clock);
  await issueCode(login);
  expect(calls).toEqual([
    { call: "start" },
    {
      call: "show",
      code,
      expiresAt: 5_040_000 + WHATSAPP_PAIRING_CODE_DISPLAY_MS,
    },
    {
      call: "show",
      code: reissued,
      expiresAt: 5_080_000 + WHATSAPP_PAIRING_CODE_DISPLAY_MS,
    },
    { call: "end", reason: "linked" },
  ]);
});

test("a display that fails is reported and never fails the login or later display calls", async () => {
  const failure = new Error("native display failed");
  const { display, calls } = fakeDisplay({}, failure);
  let linkedCount = 0;
  const { runtime } = scriptedRuntime([phone, ready, linked]);
  const { login, reported } = loginWith(runtime, () => linkedCount++, display);
  await issueCode(login);
  expect(linkedCount).toBe(1);
  expect(login.getState().message).toBe("WhatsApp account linked");
  // Both calls were still made, and both failures reported without the code.
  expect(calls.map((call) => call.call)).toEqual(["start", "show", "end"]);
  await login.openWhatsApp();
  expect(reported).toEqual([failure, failure, failure, failure]);
  expect(login.getState().message).toBe("WhatsApp could not be opened");
  for (const error of reported) expect(String(error)).not.toContain(code);
});

test("display calls never overlap: the end waits for a slow show", async () => {
  const events: string[] = [];
  const slow: PairingCodeDisplay = {
    ...withoutWindow,
    show: async () => {
      events.push("show:start");
      for (let turn = 0; turn < 20; turn++) await Promise.resolve();
      events.push("show:done");
      return { presentation: "live_activity" };
    },
    end: async () => {
      events.push("end:start");
      return { ended: true };
    },
    openWhatsApp: async () => ({ opened: true }),
  };
  const { runtime } = scriptedRuntime([phone, ready, linked]);
  const { login } = loginWith(runtime, undefined, slow);
  await issueCode(login);
  await login.openWhatsApp();
  expect(events).toEqual(["show:start", "show:done", "end:start"]);
});

test("Open WhatsApp waits for the code to be shown, and says when WhatsApp is missing", async () => {
  const events: string[] = [];
  const display: PairingCodeDisplay = {
    ...withoutWindow,
    show: async () => {
      for (let turn = 0; turn < 10; turn++) await Promise.resolve();
      events.push("show:done");
      return { presentation: "picture_in_picture" };
    },
    end: async () => ({ ended: true }),
    openWhatsApp: async () => {
      events.push("open");
      return { opened: false };
    },
  };
  const held = scriptedRuntime([phone, ready], null, { hold: true });
  const { login, reported } = loginWith(held.runtime, undefined, display);
  void issueCode(login);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await login.openWhatsApp();
  expect(events).toEqual(["show:done", "open"]);
  expect(login.getState().message).toBe(
    "WhatsApp is not installed on this phone",
  );
  expect(reported).toEqual([]);
});

// NU-14: the screen says where the platform put the code, from what the
// show call answers, so it never promises a window the phone did not draw.

/** Lets the login's queued display calls and their answers run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("the login keeps where the platform put the code until the attempt ends", async () => {
  for (const presentation of [
    "live_activity",
    "picture_in_picture",
    "notification",
    "none",
  ] as const) {
    const { display } = fakeDisplay({ presentation });
    const held = scriptedRuntime([phone, ready], null, { hold: true });
    const { login, reported } = loginWith(held.runtime, undefined, display);
    expect(login.getState().presentation).toBeNull();
    void issueCode(login);
    await settle();
    expect(login.getState().presentation).toBe(presentation);
    await login.cancel();
    expect(login.getState().presentation).toBeNull();
    expect(reported).toEqual([]);
  }
});

test("the guide's start says where the code will be, a late answer for an ended code is ignored", async () => {
  let answer: (value: r<{ presentation: "none" }>) => void = () => {};
  const display: PairingCodeDisplay = {
    ...withoutWindow,
    start: async () => ({ presentation: "picture_in_picture" }),
    show: () =>
      new Promise((resolve) => {
        answer = resolve;
      }),
    end: async () => ({ ended: true }),
    openWhatsApp: async () => ({ opened: true }),
  };
  const held = scriptedRuntime([phone, ready], null, { hold: true });
  const { login } = loginWith(held.runtime, undefined, display);
  void issueCode(login);
  await settle();
  // The guide's start answered; the show call is still on its way.
  expect(login.getState().pairingCode).toBe(code);
  expect(login.getState().presentation).toBe("picture_in_picture");
  await login.cancel();
  // Its late answer belongs to a code that is gone: it neither shows nor lingers.
  answer({ presentation: "none" });
  await login.openWhatsApp();
  expect(login.getState().presentation).toBeNull();
});

test("a display that fails is reported and the screen is told nothing is shown", async () => {
  const failure = new Error("native display failed");
  const { display } = fakeDisplay({}, failure);
  const held = scriptedRuntime([phone, ready], null, { hold: true });
  const { login, reported } = loginWith(held.runtime, undefined, display);
  void issueCode(login);
  await settle();
  expect(login.getState().presentation).toBe("none");
  // The guide's start failed, and so did showing the code.
  expect(reported).toEqual([failure, failure]);
  await login.cancel();
});

test("a re-issued code takes the platform's new answer", async () => {
  const answers = ["notification", "picture_in_picture"] as const;
  let shown = 0;
  const display: PairingCodeDisplay = {
    ...withoutWindow,
    show: async () => ({ presentation: answers[shown++] ?? "none" }),
    end: async () => ({ ended: true }),
    openWhatsApp: async () => ({ opened: true }),
  };
  const held = scriptedRuntime(
    [phone, ready, { ...ready, pairingCode: reissued }],
    null,
    { hold: true },
  );
  const { login } = loginWith(held.runtime, undefined, display);
  void issueCode(login);
  await settle();
  expect(login.getState().pairingCode).toBe(reissued);
  expect(login.getState().presentation).toBe("picture_in_picture");
  await login.cancel();
});
