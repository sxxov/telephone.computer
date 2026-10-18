import { expect, test } from "bun:test";
import { WhatsAppLoginStatus } from "@common/contracts/connector";
import { nativeBridge } from "@common/contracts/native/bridge";
import {
  PAIRING_GUIDE_STEPS,
  PairingGuideChange,
  ShowPairingCodeRequest,
} from "@common/contracts/native/pairing";
import { createPlatformBridge } from "../../../packages/client/messenger/src/native/bridge";
import { subscribePairingGuideChange } from "../../../packages/client/messenger/src/native/pairing-guide";

const code = "K7Q2-9XMB";
const expiresAt = 1_790_000_000_000;

function platformWith(reply: () => string) {
  const calls: { method: string; request: unknown }[] = [];
  const platform = createPlatformBridge({
    callPlatform: async (method: string, request: string) => {
      calls.push({ method, request: JSON.parse(request) });
      return reply();
    },
  });
  return { platform, calls };
}

const PAIRING_CALLS = [
  "startPairingGuide",
  "showPairingCode",
  "endPairingCode",
  "openWhatsApp",
];

test("the pairing platform calls are registered, name no network and generate no Go", () => {
  for (const name of PAIRING_CALLS)
    expect(Object.keys(nativeBridge.platform)).toContain(name);
  for (const name of PAIRING_CALLS)
    expect(Object.keys(nativeBridge.methods)).not.toContain(name);
});

test("startPairingGuide takes no input, so the guide cannot carry the code, and answers where the code will be seen", async () => {
  let reply = JSON.stringify({ presentation: "picture_in_picture" });
  const { platform, calls } = platformWith(() => reply);
  expect(await platform.startPairingGuide({})).toEqual({
    presentation: "picture_in_picture",
  });
  for (const presentation of [
    "live_activity",
    "notification",
    "none",
  ] as const) {
    reply = JSON.stringify({ presentation });
    expect(await platform.startPairingGuide({})).toEqual({ presentation });
  }
  for (const request of [{ code }, { network: "whatsapp" }, { step: 2 }])
    await expect(platform.startPairingGuide(request as never)).rejects.toThrow(
      "Invalid native startPairingGuide request",
    );
  for (const invalid of ["{}", '{"presentation":"window"}', "not json"]) {
    reply = invalid;
    await expect(platform.startPairingGuide({})).rejects.toThrow(
      "Invalid native startPairingGuide response",
    );
  }
  // A bad request never reaches the native side; the four good ones and three bad answers did.
  expect(calls).toHaveLength(7);
  expect(calls.every((call) => call.method === "startPairingGuide")).toBe(true);
});

test("the guide window's report is a step from 1 to the last, whether the window is open and how the link ended, and never the code", () => {
  const change = { step: 2, open: true, result: null };
  expect(PairingGuideChange.allows(change)).toBe(true);
  for (const step of [1, PAIRING_GUIDE_STEPS])
    expect(PairingGuideChange.allows({ ...change, step })).toBe(true);
  for (const result of ["linked", "expired", "failed"])
    expect(PairingGuideChange.allows({ ...change, result })).toBe(true);
  for (const bad of [
    { ...change, step: 0 },
    { ...change, step: PAIRING_GUIDE_STEPS + 1 },
    { ...change, step: 1.5 },
    { ...change, result: "cancelled" },
    { ...change, open: "yes" },
    { ...change, code },
    { step: 2, open: true },
  ])
    expect(PairingGuideChange.allows(bad)).toBe(false);
});

test("the guide window's events reach the listener when they are valid and are dropped when they are not", () => {
  const sent: ((event: r<{ change: unknown }>) => void)[] = [];
  const subscribed: string[] = [];
  const subscription = subscribePairingGuideChange(
    {
      addListener: (event, listener) => {
        subscribed.push(event);
        sent.push(listener);
        return { remove: () => undefined };
      },
    },
    (change) => heard.push({ ...change }),
  );
  const heard: unknown[] = [];
  expect(subscribed).toEqual(["onPairingGuideChange"]);
  expect(typeof subscription.remove).toBe("function");
  const send = (change: unknown) => sent[0]!({ change });
  send(JSON.stringify({ step: 3, open: true, result: null }));
  send(JSON.stringify({ step: 6, open: true, result: "linked" }));
  send(JSON.stringify({ step: 9, open: true, result: null }));
  send("not json");
  send(undefined);
  expect(heard).toEqual([
    { step: 3, open: true, result: null },
    { step: 6, open: true, result: "linked" },
  ]);
});

test("showPairingCode sends the code and its expiry, and nothing else", async () => {
  let reply = JSON.stringify({ presentation: "live_activity" });
  const { platform, calls } = platformWith(() => reply);
  expect(await platform.showPairingCode({ code, expiresAt })).toEqual({
    presentation: "live_activity",
  });
  for (const presentation of [
    "picture_in_picture",
    "notification",
    "none",
  ] as const) {
    reply = JSON.stringify({ presentation });
    expect(await platform.showPairingCode({ code, expiresAt })).toEqual({
      presentation,
    });
  }
  expect(calls[0]).toEqual({
    method: "showPairingCode",
    request: { code, expiresAt },
  });
  // A bad request never reaches the native side.
  const refused: unknown[] = [
    { code: "k7q2-9xmb", expiresAt },
    { code: "K7Q29XMB", expiresAt },
    // 0, O, I and U are not in WhatsApp's alphabet.
    { code: "K7Q2-9XM0", expiresAt },
    { code: "K7Q2-9XMO", expiresAt },
    { code: `${code}\n`, expiresAt },
    { code, expiresAt: -1 },
    { code, expiresAt: 1.5 },
    { code, expiresAt: "soon" },
    { code },
    { expiresAt },
    { code, expiresAt, network: "whatsapp" },
  ];
  for (const request of refused)
    await expect(platform.showPairingCode(request as never)).rejects.toThrow(
      "Invalid native showPairingCode request",
    );
  expect(calls).toHaveLength(4);
  for (const invalid of [
    "not json",
    "{}",
    '{"presentation":"overlay"}',
    '{"presentation":null}',
  ]) {
    reply = invalid;
    await expect(platform.showPairingCode({ code, expiresAt })).rejects.toThrow(
      "Invalid native showPairingCode response",
    );
  }
});

test("endPairingCode takes one of four reasons and answers whether a code was shown", async () => {
  let reply = JSON.stringify({ ended: true });
  const { platform, calls } = platformWith(() => reply);
  for (const reason of ["linked", "expired", "cancelled", "failed"] as const)
    expect(await platform.endPairingCode({ reason })).toEqual({ ended: true });
  reply = JSON.stringify({ ended: false });
  expect(await platform.endPairingCode({ reason: "linked" })).toEqual({
    ended: false,
  });
  expect(calls.map((call) => call.request)).toEqual([
    { reason: "linked" },
    { reason: "expired" },
    { reason: "cancelled" },
    { reason: "failed" },
    { reason: "linked" },
  ]);
  for (const request of [{}, { reason: "done" }, { reason: "linked", code }])
    await expect(platform.endPairingCode(request as never)).rejects.toThrow(
      "Invalid native endPairingCode request",
    );
  reply = '{"ended":"yes"}';
  await expect(platform.endPairingCode({ reason: "linked" })).rejects.toThrow(
    "Invalid native endPairingCode response",
  );
  expect(calls).toHaveLength(6);
});

test("openWhatsApp takes no input, so it cannot carry a deep link or the code", async () => {
  let reply = JSON.stringify({ opened: true });
  const { platform, calls } = platformWith(() => reply);
  expect(await platform.openWhatsApp({})).toEqual({ opened: true });
  reply = JSON.stringify({ opened: false });
  expect(await platform.openWhatsApp({})).toEqual({ opened: false });
  for (const request of [
    { url: "whatsapp://settings" },
    { code },
    { network: "whatsapp" },
  ])
    await expect(platform.openWhatsApp(request as never)).rejects.toThrow(
      "Invalid native openWhatsApp request",
    );
  reply = "{}";
  await expect(platform.openWhatsApp({})).rejects.toThrow(
    "Invalid native openWhatsApp response",
  );
  expect(calls).toEqual([
    { method: "openWhatsApp", request: {} },
    { method: "openWhatsApp", request: {} },
    { method: "openWhatsApp", request: {} },
  ]);
});

test("the shown code uses the alphabet the connector's login status uses", () => {
  const status = {
    version: 1,
    attemptId: "attempt-a",
    status: "pairing_code_ready",
  } as const;
  for (const sample of [code, "H3PD-4TRW", "1111-ZZZZ", "AAAA-VVVV"]) {
    expect(WhatsAppLoginStatus.allows({ ...status, pairingCode: sample })).toBe(
      true,
    );
    expect(ShowPairingCodeRequest.allows({ code: sample, expiresAt })).toBe(
      true,
    );
  }
  for (const sample of ["0AAA-AAAA", "AAAA-AAAI", "AAAA_AAAA", "AAAAAAAAA"]) {
    expect(WhatsAppLoginStatus.allows({ ...status, pairingCode: sample })).toBe(
      false,
    );
    expect(ShowPairingCodeRequest.allows({ code: sample, expiresAt })).toBe(
      false,
    );
  }
});
