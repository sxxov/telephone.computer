import { expect, test } from "bun:test";

import type {
  LocalConnection,
  LocalConnectorEvent,
  LocalRecentEventPage,
} from "../../packages/contracts/src/connector.js";
import type { SourceNetwork } from "../../packages/contracts/src/source.js";
import type { LinkedLocalAccount } from "../../messenger/src/connectors/runtime.js";
import {
  recentChatRows,
  roundRobinAccounts,
  type RecentChatRow,
  type RecentChatSample,
} from "../../messenger/src/data/recent-chats.js";

type RecentEvent = Extract<
  LocalConnectorEvent,
  { kind: "message" | "message_changed" }
>;

function account(
  network: r<SourceNetwork>,
  accountId: r<string>,
): LinkedLocalAccount {
  const connection = {
    version: 1,
    network,
    connectionId: `${accountId}-connection`,
    generation: `${accountId}-generation`,
  } satisfies LocalConnection;
  return { connection, accountId };
}

function message(
  scope: r<LinkedLocalAccount>,
  sequence: r<string>,
  conversationId: r<string>,
  observedAt?: string,
): RecentEvent {
  return {
    version: 1,
    kind: "message",
    sequence,
    eventId: `event-${scope.accountId}-${sequence}`,
    connectionId: scope.connection.connectionId,
    generation: scope.connection.generation,
    source: {
      chat: {
        network: scope.connection.network,
        accountId: scope.accountId,
        conversationId,
      },
      messageId: `message-${sequence}`,
    },
    senderId: "sender",
    sourceTimestamp: "2026-09-30T00:00:00Z",
    ...(observedAt === undefined ? {} : { observedAt }),
    text: `message ${sequence}`,
  };
}

function edit(
  scope: r<LinkedLocalAccount>,
  sequence: r<string>,
  conversationId: r<string>,
  observedAt?: string,
): RecentEvent {
  return {
    version: 1,
    kind: "message_changed",
    sequence,
    eventId: `event-${scope.accountId}-${sequence}`,
    connectionId: scope.connection.connectionId,
    generation: scope.connection.generation,
    source: {
      chat: {
        network: scope.connection.network,
        accountId: scope.accountId,
        conversationId,
      },
      messageId: `message-${sequence}`,
    },
    change: "edit",
    ...(observedAt === undefined ? {} : { observedAt }),
    text: `edited ${sequence}`,
  };
}

function sample(
  scope: r<LinkedLocalAccount>,
  events: re<RecentEvent[]>,
): RecentChatSample {
  const page = {
    version: 1,
    connectionId: scope.connection.connectionId,
    generation: scope.connection.generation,
    accountId: scope.accountId,
    events: [...events],
  } satisfies LocalRecentEventPage;
  return { account: scope, page };
}

test("round robin preserves network order, deduplicates handles, and traverses six-account windows", () => {
  const accounts = [
    account("whatsapp", "w1"),
    account("instagram", "i1"),
    account("facebook_messenger", "f1"),
    account("whatsapp", "w2"),
    account("instagram", "i2"),
    account("facebook_messenger", "f2"),
    account("whatsapp", "w3"),
    account("instagram", "i3"),
    account("whatsapp", "w1"),
  ];

  const ordered = roundRobinAccounts(accounts).map(
    (item: r<LinkedLocalAccount>) => item.accountId,
  );
  expect(ordered).toEqual(["f1", "i1", "w1", "f2", "i2", "w2", "i3", "w3"]);
  expect([ordered.slice(0, 6), ordered.slice(6, 12)]).toEqual([
    ["f1", "i1", "w1", "f2", "i2", "w2"],
    ["i3", "w3"],
  ]);
});

test("single network remains ordered across later windows", () => {
  const accounts = Array.from({ length: 8 }, (_, index) =>
    account("whatsapp", `w${index}`),
  );
  const ordered = roundRobinAccounts(accounts).map(
    (item: r<LinkedLocalAccount>) => item.accountId,
  );
  expect(ordered.slice(0, 6)).toEqual(["w0", "w1", "w2", "w3", "w4", "w5"]);
  expect(ordered.slice(6, 12)).toEqual(["w6", "w7"]);
});

test("rows dedupe chats and choose the newest local event before observed-time sorting", () => {
  const scope = account("whatsapp", "owner");
  const page = sample(scope, [
    message(scope, "10", "chat-a", "2026-09-30T11:00:00Z"),
    edit(scope, "11", "chat-a", "2026-09-30T09:00:00Z"),
    message(scope, "12", "chat-b", "2026-09-30T10:00:00Z"),
    message(scope, "9", "chat-a", "2026-09-30T12:00:00Z"),
  ]);

  const rows = recentChatRows([page]);
  expect(
    rows.map((row: r<RecentChatRow>) => [
      row.chat.conversationId,
      row.latest.sequence,
    ]),
  ).toEqual([
    ["chat-b", "12"],
    ["chat-a", "11"],
  ]);
  expect(rows[1]?.latest.kind).toBe("message_changed");
  expect(rows[1]?.page).toBe(page.page);
  expect(rows[1]?.account).toBe(scope);
});

test("unknown observed times sort last and canonical keys break timestamp ties", () => {
  const scope = account("whatsapp", "owner");
  const rows = recentChatRows([
    sample(scope, [
      message(scope, "1", "z-chat", "2026-09-30T10:00:00Z"),
      message(scope, "2", "a-chat", "2026-09-30T10:00:00Z"),
      message(scope, "3", "unknown"),
    ]),
  ]);

  expect(rows.map((row: r<RecentChatRow>) => row.chat.conversationId)).toEqual([
    "a-chat",
    "z-chat",
    "unknown",
  ]);
  expect(rows[0]?.key).toContain('"a-chat"');
});

test("duplicate events across pages retain the exact page and account scope of the winner", () => {
  const first = account("whatsapp", "owner");
  const second = account("instagram", "other-owner");
  const firstPage = sample(first, [
    message(first, "8", "shared", "2026-09-30T08:00:00Z"),
  ]);
  const winningPage = sample(first, [
    message(first, "9", "shared", "2026-09-30T07:00:00Z"),
  ]);
  const foreign = sample(second, [
    message(second, "99", "separate", "2026-09-30T09:00:00Z"),
  ]);

  const rows = recentChatRows([firstPage, winningPage, foreign]);
  const winner = rows.find(
    (row: r<RecentChatRow>) => row.chat.conversationId === "shared",
  );
  expect(winner?.latest.sequence).toBe("9");
  expect(winner?.page).toBe(winningPage.page);
  expect(winner?.account).toBe(first);
  expect(
    rows.find((row: r<RecentChatRow>) => row.chat.conversationId === "separate")
      ?.account,
  ).toBe(second);
});

test("projects six pages of forty events while retaining later UI pages", () => {
  const samples = Array.from({ length: 7 }, (_, accountIndex) => {
    const scope = account("whatsapp", `bounded-${accountIndex}`);
    const events = Array.from({ length: 41 }, (_, eventIndex) =>
      message(scope, String(eventIndex + 1), `chat-${eventIndex}`),
    );
    return sample(scope, events);
  });

  const rows = recentChatRows(samples);
  expect(rows).toHaveLength(240);
  expect(new Set(rows.map((row: r<RecentChatRow>) => row.key)).size).toBe(240);
  expect(
    rows.some(
      (row: r<RecentChatRow>) =>
        row.account.accountId === "bounded-5" &&
        row.chat.conversationId === "chat-39",
    ),
  ).toBe(true);
  expect(
    rows.some(
      (row: r<RecentChatRow>) =>
        row.account.accountId === "bounded-5" &&
        row.chat.conversationId === "chat-40",
    ),
  ).toBe(false);
  expect(
    rows.some((row: r<RecentChatRow>) => row.account.accountId === "bounded-6"),
  ).toBe(false);
  expect(rows.slice(60, 120)).toHaveLength(60);
  expect(
    rows
      .slice(60, 120)
      .some((row: r<RecentChatRow>) => row.account.accountId === "bounded-2"),
  ).toBe(true);
});
