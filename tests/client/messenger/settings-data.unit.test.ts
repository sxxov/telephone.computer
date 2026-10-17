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
import {
  draw,
  load,
  nodes,
  symbols,
  pressable,
  styleOf,
  text,
  env,
  useThemeKind,
  type Node,
} from "./ui.support";

// What Settings and Chats show of the data M13 fills in: who each linked
// account is, what a source holds back, the muted chats, the cache's size, the
// name, and each device's model and last activity.

const dir = "../features/account/components/settings";
const ProfileGroup = await load(`${dir}/ProfileGroup.tsx`, "ProfileGroup");
const ChatAppsGroup = await load(`${dir}/ChatAppsGroup.tsx`, "ChatAppsGroup");
const DevicesGroup = await load(`${dir}/DevicesGroup.tsx`, "DevicesGroup");
const NotificationsGroup = await load(
  `${dir}/NotificationsGroup.tsx`,
  "NotificationsGroup",
);
const StorageGroup = await load(`${dir}/StorageGroup.tsx`, "StorageGroup");

const noop = () => undefined;
const call = (node: r<Node>, prop = "onPress") =>
  (node.props[prop] as () => void)();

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

test("the profile row shows the name, or the account until there is one", () => {
  useThemeKind("ios-glass");
  const view = {
    kind: "signed_in",
    name: "Aisha Rahman",
    signedIn: "Signed in with Apple",
    seed: "user-1",
    signingOut: false,
    signOutFailed: false,
    onSignOut: noop,
  };
  const named = draw(ProfileGroup, { view });
  expect(text(named)).toContain("Aisha Rahman");
  expect(text(named)).toContain("Signed in with Apple");
  expect(text(named)).not.toContain("Your account");
  expect(text(draw(ProfileGroup, { view: { ...view, name: null } }))).toContain(
    "Your account",
  );
});

function chatApps(
  apps: readonly r<{
    name: string;
    network: string;
    detail: string | null;
    notice: string | null;
  }>[],
  caption = "3 apps linked. Your logins stay on this phone.",
) {
  return draw(ChatAppsGroup, {
    apps: apps.map((app) => ({ key: app.name, onAsk: noop, ...app })),
    caption,
    onLink: noop,
    more: null,
    asking: null,
    unlinking: false,
    onConfirmUnlink: noop,
    onCancel: noop,
  });
}

test("a linked app's row names its account, and says when its source holds it back or asks something", () => {
  useThemeKind("ios-glass");
  const tree = chatApps(
    [
      {
        name: "WhatsApp",
        network: "whatsapp",
        detail: "+60 12-345 6789",
        notice: null,
      },
      {
        name: "Instagram",
        network: "instagram",
        detail: "@aisha.rahman",
        notice: "blocked",
      },
      {
        name: "Messenger",
        network: "facebook_messenger",
        detail: null,
        notice: "warning",
      },
    ],
    "WhatsApp banned this account.\n\n3 apps linked.",
  );
  expect(pressable(tree, "WhatsApp, +60 12-345 6789, Linked")).toBeDefined();
  expect(pressable(tree, "Instagram, @aisha.rahman, Paused")).toBeDefined();
  expect(pressable(tree, "Messenger, Needs attention")).toBeDefined();
  expect(text(tree)).toContain("WhatsApp banned this account.");
  // The account line sits under the name, in the quiet caption style.
  const detail = nodes(tree, "Text").find(
    (node) => text(node) === "+60 12-345 6789",
  );
  expect(styleOf(detail!)).toMatchObject({
    fontSize: 13,
    color: env.theme.colors.labelSecondary,
  });
});

function devices(items: readonly r<Record<string, unknown>>[]) {
  return draw(DevicesGroup, {
    devices: items.map((item) => ({ onRevoke: noop, ...item })),
    state: "ready",
    failure: "",
    onRetry: noop,
    more: null,
    footer: "",
    asking: null,
    revoking: false,
    onConfirmRevoke: noop,
    onCancel: noop,
  });
}

test("this phone shows its model and the chip, and another phone shows its model and when it was last active", () => {
  useThemeKind("ios-glass");
  const calls: string[] = [];
  const tree = devices([
    {
      key: "a",
      title: "This phone (Pixel 8)",
      lastActive: null,
      current: true,
    },
    {
      key: "b",
      title: "iPhone 17",
      lastActive: "Last active 2h ago",
      current: false,
      onRevoke: () => calls.push("revoke"),
    },
  ]);
  expect(text(tree)).toContain("This phone (Pixel 8)This device");
  expect(text(tree)).toContain("iPhone 17Last active 2h ago");
  expect(text(tree)).not.toContain("This phone (Pixel 8)Last active");
  call(pressable(tree, "Revoke iPhone 17"));
  expect(calls).toEqual(["revoke"]);
  expect(
    nodes(tree, "Pressable").map((node) => node.props.accessibilityLabel),
  ).not.toContain("Revoke This phone (Pixel 8)");
});

test("notifications list how many chats are muted when that is known, and no row before", () => {
  useThemeKind("android");
  const draws = (muted: string | null) =>
    draw(NotificationsGroup, {
      previews: true,
      saving: false,
      caption: "Applies to this phone only.",
      muted,
      onChange: noop,
    });
  const tree = draws("2");
  expect(text(tree)).toContain("Muted chats");
  // Plain information: nothing to press, so it reads as one line to a screen reader.
  const row = nodes(tree, "View").find(
    (node) => node.props.accessibilityLabel === "Muted chats, 2",
  );
  expect(row?.props.accessible).toBe(true);
  expect(
    nodes(tree, "Pressable").map((node) => node.props.accessibilityLabel),
  ).not.toContain("Muted chats, 2");
  expect(symbols(tree, "mute")).toHaveLength(1);
  expect(text(draws("3+"))).toContain("3+");
  expect(text(draws(null))).not.toContain("Muted chats");
});

test("storage shows what the cache holds, and what the last clear freed", () => {
  useThemeKind("ios-glass");
  const draws = (extra: r<Record<string, unknown>>) =>
    draw(StorageGroup, {
      size: "",
      result: "",
      disabled: false,
      onClear: noop,
      ...extra,
    });
  expect(text(draws({}))).toContain("They load again when you open them.");
  const sized = draws({ size: "84.0 MB" });
  expect(text(sized)).toContain("84.0 MB");
  expect(text(sized)).not.toContain("They load again");
  const cleared = draws({
    size: "0 bytes",
    result: "Cleared 12 files, 84.0 MB. They load again when you open them.",
  });
  expect(text(cleared)).toContain("0 bytes");
  expect(text(cleared)).toContain("Cleared 12 files, 84.0 MB.");
});
