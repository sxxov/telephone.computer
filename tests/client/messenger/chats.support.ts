import { mock } from "bun:test";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { mergeChats } from "../../../packages/client/messenger/src/features/chats/merge";
import type { ChatListRow } from "../../../packages/client/messenger/src/features/chats/merge";
import type { ChatSummary } from "@common/contracts/native/read-model";
import { chat as summary, connection } from "./read-model.support";
import type { Component } from "./ui.support";

// The chat screen's components render to host elements by calling them (their
// render-only design, AP-21). ui.support has mocked React Native, the glass
// view and the theme; FlashList is mocked here as a host element named after
// itself, so a test reads the props the list was given.

const messenger = (path: string) =>
  fileURLToPath(
    new URL(`../../../packages/client/messenger/${path}`, import.meta.url),
  );
await mock.module(
  realpathSync(
    Bun.resolveSync(
      "@shopify/flash-list",
      messenger("src/features/chats/components/ChatsPage.tsx"),
    ),
  ),
  () => ({ FlashList: "FlashList" }),
);

/** A component of a feature, loaded by path (the root typecheck does not compile the app's TSX). */
export async function feature(path: string, name: string): Promise<Component> {
  const module = (await import(messenger(`src/features/${path}`))) as Record<
    string,
    Component
  >;
  const component = module[name];
  if (component === undefined) throw new Error(`No export ${name} in ${path}`);
  return component;
}

const whatsapp = { version: 1 as const, ...connection("whatsapp") };

/** Chat list rows for these summaries, newest first, all on one WhatsApp account. */
export function rowsOf(
  chats: readonly r<ChatSummary>[],
): readonly r<ChatListRow>[] {
  return mergeChats([{ connection: whatsapp, chats, more: false }]).rows;
}

/** A chat summary: `minute` after the base time, with these fields changed. */
export function chatWith(
  index: number,
  minute: number,
  fields: r<Partial<ChatSummary>> = {},
): ChatSummary {
  return { ...summary("whatsapp", index, minute), ...fields };
}
