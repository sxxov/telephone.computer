import { expect, test } from "bun:test";
import { WhatsAppLoginStatus } from "@common/contracts/connector";
import { nativeBridge } from "@common/contracts/native/bridge";
import { ShowPairingCodeRequest } from "@common/contracts/native/pairing";
import { createPlatformBridge } from "../../../packages/client/messenger/src/native/bridge";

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

test("the pairing platform calls are registered, name no network and generate no Go", () => {
  for (const name of ["showPairingCode", "endPairingCode", "openWhatsApp"])
    expect(Object.keys(nativeBridge.platform)).toContain(name);
  for (const name of ["showPairingCode", "endPairingCode", "openWhatsApp"])
    expect(Object.keys(nativeBridge.methods)).not.toContain(name);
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
