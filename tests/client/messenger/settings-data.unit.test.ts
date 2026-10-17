import { expect, test } from "bun:test";
import type { LocalConnection } from "@common/contracts/connector";
import type { ReadAccountProfileResponse } from "@common/contracts/native/account";
import {
  accountDetail,
  readAccountProfile,
} from "../../../packages/client/messenger/src/features/connections/account-profile";
import {
  accountNotices,
  distinctNotices,
  type AccountNotice,
} from "../../../packages/client/messenger/src/features/connections/account-status";
import {
  countMutedChats,
  mutedText,
  readCacheSize,
} from "../../../packages/client/messenger/src/features/account/storage";
import { sizeText } from "../../../packages/client/messenger/src/features/account/cache";
import { connection } from "./read-model.support";
// What Settings and Chats show of the data M13 fills in: who each linked
// account is, what a source holds back, the muted chats and the cache's size.
// The rows that show them are in settings-screen.unit.test.ts.

function local(network: LocalConnection["network"]): LocalConnection {
  return { version: 1, ...connection(network) };
}

const profile = (
  fields: r<Partial<ReadAccountProfileResponse>>,
): ReadAccountProfileResponse => ({
  phone: null,
  handle: null,
  name: null,
  ...fields,
});

test("each network names its account the way its people know it", () => {
  expect(
    accountDetail(
      "whatsapp",
      profile({ phone: "+60 12-345 6789", name: "Lychee" }),
    ),
  ).toBe("+60 12-345 6789");
  expect(accountDetail("whatsapp", profile({ name: "Lychee" }))).toBe("Lychee");
  expect(
    accountDetail(
      "instagram",
      profile({ handle: "aisha.rahman", name: "Aisha" }),
    ),
  ).toBe("@aisha.rahman");
  // Until the source gives a handle, Instagram shows the name it has.
  expect(accountDetail("instagram", profile({ name: "Aisha Rahman" }))).toBe(
    "Aisha Rahman",
  );
  expect(
    accountDetail(
      "facebook_messenger",
      profile({ name: "Aisha Rahman", phone: "+1" }),
    ),
  ).toBe("Aisha Rahman");
  expect(accountDetail("facebook_messenger", profile({}))).toBeNull();
  expect(accountDetail("whatsapp", undefined)).toBeNull();
});

test("an account's names are read through its connection", async () => {
  const requests: unknown[] = [];
  const read = await readAccountProfile(
    {
      readAccountProfile: async (request) => {
        requests.push(request);
        return profile({ handle: "aisha.rahman" });
      },
    },
    local("instagram"),
    "1784",
  );
  expect(read.handle).toBe("aisha.rahman");
  expect(requests).toEqual([{ ...connection("instagram"), accountId: "1784" }]);
});

test("each account has its own notice, and Chats says each distinct one once, blocked first", () => {
  const now = Date.parse("2026-10-17T09:00:00.000Z");
  const accounts = [
    { connection: local("whatsapp"), accountId: "a" },
    { connection: local("whatsapp"), accountId: "b" },
    { connection: local("instagram"), accountId: "c" },
    { connection: local("facebook_messenger"), accountId: "d" },
  ];
  const quiet = {
    state: "needs_primary_phone",
    reason: "quiet_source",
    retryAt: null,
  } as const;
  const ban = {
    state: "restricted",
    reason: "temporary_ban_401",
    retryAt: null,
  } as const;
  const notices = accountNotices(
    accounts,
    [quiet, quiet, ban, { state: "ok", reason: null, retryAt: null }],
    now,
  );
  expect(notices.map((notice) => notice?.tone ?? null)).toEqual([
    "warning",
    "warning",
    "blocked",
    null,
  ]);
  // Not read yet is nothing to say.
  expect(accountNotices(accounts, [], now)).toEqual([null, null, null, null]);
  const distinct = distinctNotices(notices);
  expect(distinct.map((notice: r<AccountNotice>) => notice.tone)).toEqual([
    "blocked",
    "warning",
  ]);
  expect(distinct[1]?.text).toContain("Open WhatsApp on your phone");
  expect(distinctNotices([null, null])).toEqual([]);
});

test("the cache's size and the muted chats add up over the connections, naming any that could not say", async () => {
  const failures: string[] = [];
  const report = (error: unknown) => failures.push(String(error));
  const bridge = {
    readMediaCacheSize: async ({ network }: r<{ network: string }>) => {
      if (network === "instagram") throw new Error("instagram closed");
      return network === "whatsapp"
        ? { bytes: 84 * 1024 * 1024, files: 30 }
        : { bytes: 1024, files: 2 };
    },
    countMutedChats: async ({ network }: r<{ network: string }>) => {
      if (network === "instagram") throw new Error("instagram closed");
      return { muted: network === "whatsapp" ? 2 : 1 };
    },
  };
  const connections = [
    local("whatsapp"),
    local("instagram"),
    local("facebook_messenger"),
  ];
  const size = await readCacheSize({ bridge, report }, connections);
  expect(size).toEqual({
    bytes: 84 * 1024 * 1024 + 1024,
    files: 32,
    failed: ["instagram"],
  });
  const muted = await countMutedChats({ bridge, report }, connections);
  expect(muted).toEqual({ muted: 3, failed: ["instagram"] });
  expect(failures).toHaveLength(2);
  // A count that could not be whole says "at least".
  expect(mutedText(muted)).toBe("3+");
  expect(mutedText({ muted: 2, failed: [] })).toBe("2");
  expect(sizeText(size.bytes)).toBe("84.0 MB");
  expect(await readCacheSize({ bridge, report }, [])).toEqual({
    bytes: 0,
    files: 0,
    failed: [],
  });
});
