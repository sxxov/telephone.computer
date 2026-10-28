import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { mock } from "bun:test";
import "./ui.support";
import { said } from "./space-native.support";
import { formRows } from "./form-rows.support";
import { draw, useThemeKind, type ThemeKind } from "./ui.support";

// A chat in no Space (CHATSETTINGS-5/-6): the page the free state sees, drawn through the real screen. Its Memories
// section ends in Clear all memories and Privacy & Security follows it directly: no Space section, no caption, no gap.
// The shared Space selections cannot be changed on the shared stack to capture this, so the screen is drawn here with the
// reads it makes answered by stand-ins at their own modules.

const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
  );

const CHAT_KEY = "c".repeat(64);
const target = {
  chatKey: CHAT_KEY,
  title: "Mum",
  group: false,
  unlisted: false,
  avatar: null,
  chat: null,
  connection: {
    network: "whatsapp",
    connectionId: "connection-1",
    generation: 1,
  },
};
const FEATURES = {
  disappearing: "Off",
  encryption: "Messages are end-to-end encrypted",
};

/** A module that has these exports and no others (the real one loads the native bridge). */
async function stand(path: string, replaced: r<Record<string, unknown>>) {
  await mock.module(messenger(`src/${path}`), () => ({ ...replaced }));
}
/** A section the test does not look at: a marker of its name, so the order of the page is still read. */
async function marker(path: string, name: string) {
  await mock.module(messenger(`src/${path}`), () => ({
    [name]: () => ({ type: "Marker", props: { name } }),
  }));
}

const idle = { status: "idle", data: undefined, mutate: () => undefined };
await stand("features/chats/api.ts", {
  useChatList: () => ({ rows: [] }),
});
await stand("features/connections/api.ts", {
  useLinkedAccounts: () => ({
    accounts: [],
    more: [],
    status: "Ready",
    inventory: "ready",
  }),
});
await stand("features/conversation/api.ts", {
  useConversationTarget: () => target,
});
await stand("features/groups/api.ts", {
  useChangeSelection: () => undefined,
  usePaidAccount: () => ({
    kind: "ready",
    account: { userId: "me", api: { client: {} } },
  }),
});
await stand("features/memories/api.ts", {
  useClearChatMemories: () => idle,
  useClearMemoriesProgress: () => ({ progress: null, failed: false }),
});
await stand("features/chat-settings/api.ts", {
  useSourceFeatures: () => FEATURES,
  useChatMemoryCount: () => ({ kind: "ready", count: 12, more: false }),
  // The chat is in neither of the person's Spaces.
  useChatSpace: () => ({ kind: "none" }),
});
await stand("features/chat-settings/profile.ts", {
  useChatProfile: () => ({ name: "Mum", subtitle: "WhatsApp" }),
});
await stand("features/chat-settings/ready.ts", {
  useSettingsReady: () => true,
});
await marker(
  "features/chat-settings/components/MediaSection.tsx",
  "MediaSection",
);
await marker(
  "features/chat-settings/components/StarredSection.tsx",
  "StarredSection",
);
await marker(
  "features/chat-settings/components/MembersSection.tsx",
  "MembersSection",
);
await marker(
  "features/chat-settings/components/LeaveSection.tsx",
  "LeaveSection",
);

const { ChatSettingsScreen } = (await import(
  messenger("src/features/chat-settings/screens/ChatSettingsScreen.tsx")
)) as { ChatSettingsScreen: () => unknown };

const KINDS: ThemeKind[] = ["ios", "android"];

test("a chat in no Space: Memories ends in Clear all memories and Privacy & Security follows it, with no Space section", () => {
  for (const kind of KINDS) {
    useThemeKind(kind);
    const tree = draw(ChatSettingsScreen, {});
    const labels = formRows(tree).map((row) => row.label);
    // Memories, then straight to Privacy & Security: the rows of the one follow the rows of the other.
    const clear = labels.indexOf("Clear all memories");
    const privacy = labels.indexOf("Disappearing messages, Off");
    expect(clear, kind).toBeGreaterThanOrEqual(0);
    expect(privacy, kind).toBe(clear + 1);
    expect(
      labels.some((label) => label.startsWith("View Space")),
      kind,
    ).toBe(false);
    const words = said(tree);
    expect(words, kind).not.toContain("Remove from Space");
    expect(words, kind).not.toContain("stop being shared");
    expect(words, kind).toContain("Privacy & Security");
    // The phone's own sections are all there: the page is whole, not cut at the missing Space.
    expect(words, kind).toContain("Encryption");
  }
  useThemeKind("ios");
});
