import { expect, test } from "bun:test";
import {
  bypassGrants,
  linkedWhatsAppPhone,
} from "../../../packages/client/messenger/src/features/billing/bypass";
import { liveStagingBypass } from "../../../packages/client/messenger/src/features/billing/config";
import { claimPlanBypass } from "../../../packages/client/messenger/src/features/billing/requests";
import { scriptedClient } from "./api.support";

// The staging plan bypass on the phone (C150): which number it sends, when it sends one, and what the answer means.
const account = (network: "whatsapp" | "instagram", accountId: string) => ({
  connection: {
    version: 1 as const,
    network,
    connectionId: `${network}-c`,
    generation: "1",
  },
  accountId,
});
const profile = (phone: string | null) => ({
  phone,
  handle: null,
  name: null,
});

test("a profile's number is sent as E.164, and only a real number is", () => {
  const sent = (text: string) =>
    linkedWhatsAppPhone([account("whatsapp", "wa")], [profile(text)]);
  expect(sent("+65 9123 4567")).toBe("+6591234567");
  expect(sent("+1 (415) 555-0100")).toBe("+14155550100");
  expect(sent("6591234567")).toBe("+6591234567");
  for (const text of [
    "",
    "~Alex",
    "+0 123 456 789",
    "12345",
    "+1234567890123456",
  ])
    expect(sent(text)).toBeNull();
});

test("the number is the first linked WhatsApp account's, never another app's", () => {
  const accounts = [
    account("instagram", "ig"),
    account("whatsapp", "wa-1"),
    account("whatsapp", "wa-2"),
  ];
  expect(
    linkedWhatsAppPhone(accounts, [
      profile("+1 415 555 0100"),
      profile("+65 9123 4567"),
      profile("+60 12 345 6789"),
    ]),
  ).toBe("+6591234567");
  // Not read yet, or WhatsApp has not told the device: no number, so nothing is sent.
  expect(linkedWhatsAppPhone(accounts, [undefined, undefined, undefined])).toBe(
    null,
  );
  expect(
    linkedWhatsAppPhone(accounts, [profile(null), profile(null), undefined]),
  ).toBe(null);
  expect(linkedWhatsAppPhone([], [])).toBeNull();
});

test("without a number nothing is asked; with one the server's answer decides", async () => {
  const asked: string[] = [];
  const api = (granted: boolean) => ({
    planBypass: (phone: string) => {
      asked.push(phone);
      return Promise.resolve(granted);
    },
  });
  expect(await bypassGrants(api(true), null)).toBe(false);
  expect(asked).toEqual([]);
  expect(await bypassGrants(api(true), "+6591234567")).toBe(true);
  expect(await bypassGrants(api(false), "+6591234567")).toBe(false);
  expect(asked).toEqual(["+6591234567", "+6591234567"]);
});

test("the claim posts the number to the plan bypass route and reads granted or none", async () => {
  const granted = scriptedClient(() =>
    Response.json({ kind: "granted", plan: "team", more: 1 }),
  );
  expect(await claimPlanBypass(granted.client, "+6591234567")).toBe(true);
  expect(granted.sent).toEqual([
    {
      url: "https://api.example.test/v2/billing/plan-bypass",
      method: "POST",
      body: JSON.stringify({ phone: "+6591234567" }),
    },
  ]);
  const none = scriptedClient(() => Response.json({ kind: "none" }));
  expect(await claimPlanBypass(none.client, "+6591234567")).toBe(false);
});

test("only a build with EXPO_PUBLIC_STAGING_PLAN_BYPASS=1 is a staging build", () => {
  const key = "EXPO_PUBLIC_STAGING_PLAN_BYPASS";
  const previous = process.env[key];
  try {
    for (const [value, expected] of [
      ["1", true],
      [undefined, false],
      ["", false],
      ["0", false],
      ["true", false],
    ] as const) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
      expect(liveStagingBypass()).toBe(expected);
    }
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
});
