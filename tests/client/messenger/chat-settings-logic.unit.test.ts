import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import {
  clearCaption,
  clearStep,
} from "../../../packages/client/messenger/src/features/chat-settings/clear";
import {
  chatMemoryCountQuery,
  clearMessage,
  countValue,
  hasMemories,
} from "../../../packages/client/messenger/src/features/chat-settings/memory-count";
import {
  isNoHandler,
  openSourceApp,
  openStatusText,
} from "../../../packages/client/messenger/src/features/chat-settings/open-app";
import {
  hasLeaveOptions,
  hasSettings,
  leaveStateOf,
  NO_SOURCE_FEATURES,
} from "../../../packages/client/messenger/src/features/chat-settings/source-features";
import {
  chatSpaceOf,
  removeRequest,
} from "../../../packages/client/messenger/src/features/chat-settings/space";
import {
  detailText,
  removeFromSpaceText,
  sourceCaption,
} from "../../../packages/client/messenger/src/features/chat-settings/text";
import { chatSettingsRoute } from "../../../packages/client/messenger/src/features/conversation/routes";
import { memoryKeys } from "../../../packages/client/messenger/src/features/memories/queries";
import { scriptedClient } from "./api.support";
import { queryHarness } from "./query.support";

// What the chat settings decide before they draw (ui.md 3.5): the member line, the memory
// count and the clear that follows it, how the source app opens, which Space the chat is in
// and what removing it asks of the server, and which source options exist.

const CHAT_KEY = "c".repeat(64);
const harness = queryHarness();
afterEach(() => harness.reset());

test("the header's second line is the member count when known, else the source app", () => {
  expect(detailText("whatsapp", 1)).toBe("1 member");
  expect(detailText("whatsapp", 6)).toBe("6 members");
  expect(detailText("whatsapp", null)).toBe("WhatsApp");
  expect(detailText("facebook_messenger", null)).toBe("Messenger");
});

test("the closing caption names the chat's own source app", () => {
  expect(sourceCaption("whatsapp")).toBe(
    "Options follow what WhatsApp supports for this chat.",
  );
  expect(sourceCaption("instagram")).toBe(
    "Options follow what Instagram supports for this chat.",
  );
  expect(sourceCaption("facebook_messenger")).toBe(
    "Options follow what Messenger supports for this chat.",
  );
  expect(removeFromSpaceText("Family")).toBe(
    "Memories from this chat stop being shared with Family members.",
  );
});

function listed(id: string, status: string) {
  return {
    id,
    text: "Memory",
    sourceStartAt: "2026-10-12T09:00:00.000Z",
    sourceEndAt: "2026-10-12T09:00:00.000Z",
    recordedAt: 1_000,
    status,
    supersededBy: [],
    reasons: [],
    speakerRef: null,
    subjectRef: null,
    citations: [
      {
        sourceMessageId: "m",
        revision: "original",
        sentAt: "2026-10-12T09:00:00.000Z",
      },
    ],
  };
}

/** What the count query reads from one answer of the API, and what it sent. */
async function tallied(answer: r<Record<string, unknown>>) {
  const { client, sent } = scriptedClient(() => Response.json(answer));
  const options = chatMemoryCountQuery(client, "user-1", CHAT_KEY);
  return {
    sent,
    key: [...options.queryKey],
    tally: await harness.client().fetchQuery(options),
  };
}

test("a chat's memory count is its active memories, and a longer list reads as at least that many", async () => {
  const items = ["active", "superseded", "invalidated", "active"].map(
    (status, index) => listed(`m-${index}`, status),
  );
  expect(
    (await tallied({ kind: "memories", items, next: null })).tally,
  ).toEqual({
    count: 2,
    more: false,
  });
  expect(
    (
      await tallied({
        kind: "memories",
        items,
        next: "2026-10-12T09:00:00.000Z.1000.m-3",
      })
    ).tally,
  ).toEqual({ count: 2, more: true });
  expect((await tallied({ kind: "tenant_unavailable" })).tally).toBeNull();
  expect(countValue({ kind: "loading" })).toBeUndefined();
  expect(countValue({ kind: "failed" })).toBeUndefined();
  expect(countValue({ kind: "ready", count: 12, more: false })).toBe("12");
  expect(countValue({ kind: "ready", count: 50, more: true })).toBe("50+");
  expect(countValue({ kind: "ready", count: 0, more: false })).toBe("0");
});

test("Clear all memories is offered only when there is something to clear", () => {
  expect(hasMemories({ kind: "loading" })).toBe(false);
  expect(hasMemories({ kind: "failed" })).toBe(false);
  expect(hasMemories({ kind: "ready", count: 0, more: false })).toBe(false);
  expect(hasMemories({ kind: "ready", count: 3, more: false })).toBe(true);
  expect(hasMemories({ kind: "ready", count: 0, more: true })).toBe(true);
});

test("the clear question names the count only when it is exact", () => {
  expect(
    clearMessage({ kind: "ready", count: 12, more: false }, "Tan family"),
  ).toBe(
    "The 12 memories from Tan family will no longer be used for suggestions.",
  );
  expect(
    clearMessage({ kind: "ready", count: 1, more: false }, "Tan family"),
  ).toBe("The memory from Tan family will no longer be used for suggestions.");
  for (const count of [
    { kind: "ready", count: 50, more: true },
    { kind: "loading" },
    { kind: "failed" },
  ] as const)
    expect(clearMessage(count, "Tan family")).toBe(
      "The memories from Tan family will no longer be used for suggestions.",
    );
});

test("the count is read once from the chat's newest page, under the memory keys so a clear reads it again", async () => {
  const read = await tallied({ kind: "memories", items: [], next: null });
  expect(read.key.slice(0, 2)).toEqual([...memoryKeys.all("user-1")]);
  expect(read.sent).toHaveLength(1);
  const url = new URL(read.sent[0]!.url);
  expect(url.pathname).toBe("/v2/memories");
  expect(url.searchParams.get("chatKey")).toBe(CHAT_KEY);
  expect(read.tally).toEqual({ count: 0, more: false });
});

const start = (status: string, data?: object) => ({ status, data }) as never;
const status = (state: string, clearedCount = 0) =>
  ({ kind: "status", state, clearedCount }) as never;

test("a clear is clearing until the server says its last batch is done", () => {
  expect(clearStep(start("idle"), null, false)).toBe("idle");
  expect(clearStep(start("pending"), null, false)).toBe("clearing");
  expect(clearStep(start("error"), null, false)).toBe("failed");
  const started = start("success", { kind: "started", jobId: "job-1" });
  expect(clearStep(started, null, false)).toBe("clearing");
  expect(clearStep(started, status("pending", 500), false)).toBe("clearing");
  expect(clearStep(started, status("done", 2000), false)).toBe("cleared");
  expect(clearStep(started, status("failed", 500), false)).toBe("failed");
  expect(clearStep(started, { kind: "not_found" }, false)).toBe("failed");
  // A clear already running for the chat is the one that is followed.
  expect(
    clearStep(
      start("success", { kind: "existing", jobId: "job-1" }),
      null,
      false,
    ),
  ).toBe("clearing");
  // A progress read that failed says so, and trying again follows the same clear.
  expect(clearStep(started, null, true)).toBe("failed");
});

test("a chat the server does not know has nothing to clear, a busy server asks to wait, and an unreadable answer fails", () => {
  const answer = (kind: string) =>
    clearStep(start("success", { kind }), null, false);
  expect(answer("not_found")).toBe("cleared");
  expect(answer("capacity_exhausted")).toBe("busy");
  expect(answer("unavailable")).toBe("failed");
  expect(answer("unsupported")).toBe("failed");
  expect(clearStep(start("success"), null, false)).toBe("failed");
});

test("each step has its own caption, and an idle clear says nothing", () => {
  expect(clearCaption("idle")).toBeUndefined();
  expect(clearCaption("clearing")).toBe("Clearing memories…");
  expect(clearCaption("cleared")).toBe("Memories cleared.");
  expect(clearCaption("failed")).toBe("Couldn't clear memories. Try again.");
  expect(clearCaption("busy")).toContain("Try again shortly");
});

test("Open in app opens WhatsApp through the connector and the other apps by their launch scheme, never a chat", async () => {
  const opened: string[] = [];
  const openers = {
    whatsapp: async () => {
      opened.push("whatsapp");
      return true;
    },
    url: async (url: string) => {
      opened.push(url);
      return url.startsWith("instagram");
    },
  };
  expect(await openSourceApp("whatsapp", openers)).toBe(true);
  expect(await openSourceApp("instagram", openers)).toBe(true);
  expect(await openSourceApp("facebook_messenger", openers)).toBe(false);
  expect(opened).toEqual(["whatsapp", "instagram://app", "fb-messenger://"]);
});

test("only React Native's no-handler failure means the app is missing; any other failure is not", () => {
  expect(isNoHandler(new Error("Unable to open URL: instagram://app"))).toBe(
    true,
  );
  expect(
    isNoHandler(
      new Error("Could not open URL 'instagram://app': No Activity found"),
    ),
  ).toBe(true);
  expect(isNoHandler(new Error("Network request failed"))).toBe(false);
  expect(isNoHandler("Unable to open URL")).toBe(false);
});

test("the line under the actions says when the app is opening, is not installed, or failed", () => {
  const say = (state: string, data?: boolean) =>
    openStatusText("whatsapp", { status: state, data } as never);
  expect(say("idle")).toBeNull();
  expect(say("pending")).toBe("Opening WhatsApp…");
  expect(say("success", true)).toBeNull();
  expect(say("success", false)).toBe(
    "Couldn't open WhatsApp. Is it installed on this phone?",
  );
  expect(say("error")).toBe("Couldn't open WhatsApp.");
  expect(
    openStatusText("facebook_messenger", { status: "error", data: undefined }),
  ).toBe("Couldn't open Messenger.");
});

const explicit = (...keys: readonly string[]) =>
  ({
    mode: "explicit",
    accessEpoch: 3,
    keys: new Set(keys),
    complete: true,
  }) as const;
const everything = {
  mode: "all",
  accessEpoch: 3,
  keys: new Set<string>(),
  complete: true,
} as const;
const space = (groupId: string, name: string) =>
  ({ groupId, name, status: "active" }) as never;
const settled = { selections: [], pending: false };

test("the chat's Space is the first active Space whose chats hold it, and none is claimed before every Space is read", () => {
  const spaces = [space("g1", "Family"), space("g2", "Work")];
  const reads = {
    selections: [explicit("other"), explicit("a")],
    pending: false,
  };
  expect(chatSpaceOf("a", spaces, reads as never, false)).toEqual({
    kind: "in",
    groupId: "g2",
    name: "Work",
    selection: explicit("a"),
  });
  expect(chatSpaceOf("zzz", spaces, reads as never, false)).toEqual({
    kind: "none",
  });
  // Select All holds every chat, those found later too.
  expect(
    chatSpaceOf(
      "zzz",
      spaces,
      { selections: [null, everything], pending: false } as never,
      false,
    ),
  ).toMatchObject({ kind: "in", groupId: "g2" });
  // A Space whose chats could not be read names nothing, rather than a wrong Space.
  expect(
    chatSpaceOf(
      "a",
      spaces,
      { selections: [null, null], pending: false } as never,
      false,
    ),
  ).toEqual({ kind: "none" });
  expect(
    chatSpaceOf("a", spaces, { ...settled, pending: true } as never, false),
  ).toEqual({
    kind: "loading",
  });
  expect(chatSpaceOf("a", [], settled as never, true)).toEqual({
    kind: "loading",
  });
  expect(chatSpaceOf("a", [], settled as never, false)).toEqual({
    kind: "none",
  });
});

test("removing a chat from a chosen list tells the server about that chat, and from Select All about every chat on the phone", () => {
  const loaded = [{ chatKey: "a" }, { chatKey: "b" }, { chatKey: "c" }];
  expect(removeRequest(explicit("a", "b"), "a", loaded)).toEqual({
    change: { kind: "unassign", chatKey: "a" },
    chats: [{ chatKey: "a" }],
  });
  expect(removeRequest(everything, "a", loaded)).toEqual({
    change: { kind: "unassign", chatKey: "a" },
    chats: loaded,
  });
});

test("a source shows an option only when it reports it", () => {
  expect(hasSettings(NO_SOURCE_FEATURES)).toBe(false);
  expect(hasLeaveOptions(NO_SOURCE_FEATURES)).toBe(false);
  expect(hasSettings({ description: "Sunday lunch" })).toBe(false);
  for (const features of [
    { disappearing: "Off" },
    { encryption: "Messages are end-to-end encrypted" },
    { permissions: "Only admins can change this." },
    { invite: () => undefined },
  ])
    expect(hasSettings(features)).toBe(true);
  expect(hasLeaveOptions({ exit: async () => undefined })).toBe(true);
  expect(hasLeaveOptions({ report: async () => undefined })).toBe(true);
  expect(hasLeaveOptions({ invite: () => undefined })).toBe(false);
});

test("an Exit or Report action is idle, pending, done or failed as its mutation is", () => {
  expect(leaveStateOf("idle")).toBe("idle");
  expect(leaveStateOf("pending")).toBe("pending");
  expect(leaveStateOf("success")).toBe("done");
  expect(leaveStateOf("error")).toBe("failed");
});

test("the settings route the conversation links is a route file, and the stack names it and draws its own header", () => {
  const route = chatSettingsRoute({ chatKey: CHAT_KEY, network: "whatsapp" });
  const app = new URL(
    "../../../packages/client/messenger/app/",
    import.meta.url,
  );
  const file = new URL(`.${route.pathname}.tsx`, app);
  expect(existsSync(file)).toBe(true);
  expect(readFileSync(file, "utf8")).toContain("ChatSettingsScreen as default");
  const layout = readFileSync(new URL("_layout.tsx", app), "utf8");
  const name = route.pathname.slice(1);
  expect(layout).toContain(`name="${name}"`);
  expect(layout.slice(layout.indexOf(`name="${name}"`))).toContain(
    "headerShown: false",
  );
});
