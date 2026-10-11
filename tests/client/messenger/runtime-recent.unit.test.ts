import { expect, mock, test } from "bun:test";

import type {
  LocalConnection,
  LocalConnectorEvent,
  LocalEventPage,
  LocalRecentEventPage,
} from "@common/contracts/connector";
import { LocalEventPage as LocalEventPageSchema } from "@common/contracts/connector";
import { LocalRecentEventPage as LocalRecentEventPageSchema } from "@common/contracts/connector";
import { recentChatRows } from "../../../packages/client/messenger/src/data/recent-chats.js";

type RecentEvent = Extract<LocalConnectorEvent, { kind: "message" }>;

type NativeCall = {
  network: string;
  connectionId: string;
  generation: string;
  accountId: string;
  before: string;
  limit: number;
};

type ForwardCall = {
  network: string;
  connectionId: string;
  generation: string;
  accountId: string;
  after: string;
  limit: number;
};

const nativeState: {
  calls: NativeCall[];
  response: string;
  forwardCalls: ForwardCall[];
  forwardResponse: string;
} = {
  calls: [],
  response: "",
  forwardCalls: [],
  forwardResponse: "",
};

await mock.module(
  "../../../packages/client/messenger/modules/connector-runtime",
  () => ({
    ConnectorRuntime: {
      async readEvents(
        network: r<string>,
        connectionId: r<string>,
        generation: r<string>,
        accountId: r<string>,
        after: r<string>,
        limit: r<number>,
      ): Promise<string> {
        nativeState.forwardCalls.push({
          network,
          connectionId,
          generation,
          accountId,
          after,
          limit,
        });
        return nativeState.forwardResponse;
      },
      async readRecentEvents(
        network: r<string>,
        connectionId: r<string>,
        generation: r<string>,
        accountId: r<string>,
        before: r<string>,
        limit: r<number>,
      ): Promise<string> {
        nativeState.calls.push({
          network,
          connectionId,
          generation,
          accountId,
          before,
          limit,
        });
        return nativeState.response;
      },
    },
  }),
);

const { readConnectorEvents, readRecentConnectorEvents } =
  await import("../../../packages/client/messenger/src/connectors/runtime.js");

const connection = {
  version: 1,
  network: "whatsapp",
  connectionId: "connection-a",
  generation: "generation-a",
} satisfies LocalConnection;

function messageEvent(
  sequence: r<string>,
  overrides: r<Partial<RecentEvent>> = {},
): RecentEvent {
  return {
    version: 1,
    kind: "message",
    sequence,
    eventId: `$event-${sequence}:telephone.local`,
    connectionId: connection.connectionId,
    generation: connection.generation,
    source: {
      chat: {
        network: connection.network,
        accountId: "account-a",
        conversationId: "chat-a",
      },
      messageId: `message-${sequence}`,
    },
    senderId: "sender-a",
    sourceTimestamp: "2026-09-30T08:00:00Z",
    text: `message ${sequence}`,
    ...overrides,
  };
}

function recentPage(
  events: r<readonly LocalConnectorEvent[]>,
  overrides: r<Partial<LocalRecentEventPage>> = {},
): LocalRecentEventPage {
  return LocalRecentEventPageSchema.assert({
    version: 1,
    connectionId: connection.connectionId,
    generation: connection.generation,
    accountId: "account-a",
    events,
    ...overrides,
  });
}

function setNativeResponse(page: r<LocalRecentEventPage>): void {
  nativeState.calls = [];
  nativeState.response = JSON.stringify(page);
}

function setNativeRawResponse(response: r<string>): void {
  nativeState.calls = [];
  nativeState.response = response;
}

function forwardPage(
  events: r<readonly LocalConnectorEvent[]>,
  overrides: r<Partial<LocalEventPage>> = {},
): LocalEventPage {
  return LocalEventPageSchema.assert({
    version: 1,
    connectionId: connection.connectionId,
    generation: connection.generation,
    events,
    ...overrides,
  });
}

function setForwardNativeResponse(page: r<LocalEventPage>): void {
  nativeState.forwardCalls = [];
  nativeState.forwardResponse = JSON.stringify(page);
}

function setForwardNativeRawResponse(response: r<string>): void {
  nativeState.forwardCalls = [];
  nativeState.forwardResponse = response;
}

function editEvent(
  sequence: r<string>,
  accountId: r<string> = "account-a",
  network: r<
    Extract<LocalConnectorEvent, { kind: "login_progress" }>["network"]
  > = connection.network,
  change: r<"edit" | "delete"> = "edit",
): Extract<LocalConnectorEvent, { kind: "message_changed" }> {
  return {
    version: 1,
    kind: "message_changed",
    sequence,
    eventId: `$event-${sequence}:telephone.local`,
    connectionId: connection.connectionId,
    generation: connection.generation,
    source: {
      chat: { network, accountId, conversationId: "chat-a" },
      messageId: `message-${sequence}`,
      revisionId: `revision-${sequence}`,
    },
    change,
    text: `edited ${sequence}`,
  };
}

function deleteEvent(
  sequence: r<string>,
): Extract<LocalConnectorEvent, { kind: "message_changed" }> {
  return {
    version: 1,
    kind: "message_changed",
    sequence,
    eventId: `$event-${sequence}:telephone.local`,
    connectionId: connection.connectionId,
    generation: connection.generation,
    source: {
      chat: {
        network: connection.network,
        accountId: "account-a",
        conversationId: "chat-a",
      },
      messageId: `message-${sequence}`,
    },
    change: "delete",
    observedAt: "2026-09-30T08:01:00Z",
  };
}

test("recent event reader validates cursor and limit before native call", async () => {
  setNativeResponse(recentPage([]));
  for (const before of ["0", "02", "9223372036854775808"]) {
    await expect(
      readRecentConnectorEvents(connection, "account-a", before, 10),
    ).rejects.toThrow();
  }
  for (const limit of [0, 1.5, 101]) {
    await expect(
      readRecentConnectorEvents(connection, "account-a", null, limit),
    ).rejects.toThrow("Invalid recent local connector page limit");
  }
  expect(nativeState.calls).toEqual([]);
});

test("recent event reader sends scoped native arguments and accepts descending pages", async () => {
  setNativeResponse(
    recentPage([messageEvent("9"), messageEvent("8")], {
      nextOlderThan: "8",
    }),
  );
  const page = await readRecentConnectorEvents(
    connection,
    "account-a",
    "10",
    2,
  );

  expect(nativeState.calls).toEqual([
    {
      network: "whatsapp",
      connectionId: "connection-a",
      generation: "generation-a",
      accountId: "account-a",
      before: "10",
      limit: 2,
    },
  ]);
  expect(page.nextOlderThan).toBe("8");
  const sequences: string[] = [];
  for (const event of page.events) sequences.push(event.sequence);
  expect(sequences).toEqual(["9", "8"]);
});

test("recent event reader rejects malformed and foreign page envelopes", async () => {
  const valid = recentPage([messageEvent("8")], { nextOlderThan: "8" });
  for (const response of [
    "not-json",
    JSON.stringify({ ...valid, unexpected: true }),
    JSON.stringify({ ...valid, connectionId: "connection-b" }),
    JSON.stringify({ ...valid, generation: "generation-b" }),
    JSON.stringify({ ...valid, accountId: "account-b" }),
  ]) {
    setNativeRawResponse(response);
    await expect(
      readRecentConnectorEvents(connection, "account-a", null, 10),
    ).rejects.toThrow();
    expect(nativeState.calls).toHaveLength(1);
  }
});

test("recent event reader rejects a cursor that disagrees with the last event", async () => {
  setNativeResponse(
    recentPage([messageEvent("8"), messageEvent("7")], {
      nextOlderThan: "8",
    }),
  );
  await expect(
    readRecentConnectorEvents(connection, "account-a", null, 10),
  ).rejects.toThrow("Native connector returned a foreign recent event page");
});

test("recent event reader rejects invalid ordering and event scope", async () => {
  const invalidPages = [
    recentPage([messageEvent("8"), messageEvent("9")], {
      nextOlderThan: "9",
    }),
    recentPage([messageEvent("8"), messageEvent("8")], {
      nextOlderThan: "8",
    }),
    recentPage([messageEvent("10")], { nextOlderThan: "10" }),
    recentPage([
      messageEvent("8", {
        connectionId: "connection-b",
      }),
    ]),
    recentPage([
      messageEvent("8", {
        generation: "generation-b",
      }),
    ]),
    recentPage([
      messageEvent("8", {
        source: {
          chat: {
            network: "instagram",
            accountId: "account-a",
            conversationId: "chat-a",
          },
          messageId: "message-8",
        },
      }),
    ]),
    recentPage([
      messageEvent("8", {
        source: {
          chat: {
            network: "whatsapp",
            accountId: "account-b",
            conversationId: "chat-a",
          },
          messageId: "message-8",
        },
      }),
    ]),
    recentPage([
      {
        version: 1,
        kind: "connection_status",
        sequence: "8",
        connectionId: connection.connectionId,
        generation: connection.generation,
        network: connection.network,
        status: "connected",
      },
    ]),
  ];

  for (const page of invalidPages) {
    setNativeResponse(page);
    await expect(
      readRecentConnectorEvents(connection, "account-a", "9", 10),
    ).rejects.toThrow();
  }

  const malformedEvent = {
    ...messageEvent("8"),
    sequence: "invalid",
  };
  setNativeRawResponse(
    JSON.stringify({ ...recentPage([]), events: [malformedEvent] }),
  );
  await expect(
    readRecentConnectorEvents(connection, "account-a", "9", 10),
  ).rejects.toThrow();
});

test("recent event reader enforces the requested event count", async () => {
  setNativeResponse(
    recentPage([messageEvent("8"), messageEvent("7")], {
      nextOlderThan: "7",
    }),
  );
  await expect(
    readRecentConnectorEvents(connection, "account-a", null, 1),
  ).rejects.toThrow();
});

test("recent event reader preserves and validates optional original message time", async () => {
  const timestamp = "2026-09-30T08:00:00.123456789Z";
  const event = messageEvent("8", {
    sourceTimestamp: timestamp,
    originalMessageAt: timestamp,
  });
  setNativeResponse(recentPage([event]));
  const page = await readRecentConnectorEvents(
    connection,
    "account-a",
    null,
    10,
  );
  expect(page.events[0]).toMatchObject({ originalMessageAt: timestamp });

  const changedFraction = {
    ...event,
    originalMessageAt: "2026-09-30T08:00:00.123456788Z",
  };
  const otherNetwork = {
    ...event,
    source: {
      ...event.source,
      chat: { ...event.source.chat, network: "instagram" },
    },
  };
  for (const invalidEvent of [changedFraction, otherNetwork]) {
    setNativeRawResponse(
      JSON.stringify({ ...recentPage([]), events: [invalidEvent] }),
    );
    await expect(
      readRecentConnectorEvents(connection, "account-a", null, 10),
    ).rejects.toThrow();
  }
});

test("recent deletion observations reach recent rows without message content", async () => {
  const deletion = deleteEvent("4");
  setNativeResponse(
    recentPage([deletion], { nextOlderThan: deletion.sequence }),
  );
  const page = await readRecentConnectorEvents(
    connection,
    "account-a",
    null,
    10,
  );
  const rows = recentChatRows([
    { account: { connection, accountId: "account-a" }, page },
  ]);

  expect(rows).toHaveLength(1);
  expect(rows[0]?.latest).toEqual(deletion);
  expect(rows[0]?.latest.kind).toBe("message_changed");
  if (rows[0]?.latest.kind !== "message_changed")
    throw new Error("Expected message deletion observation");
  expect(rows[0].latest.change).toBe("delete");
  expect(rows[0].latest.source).toEqual(deletion.source);
  expect(rows[0].latest).not.toHaveProperty("text");
  expect(rows[0].latest.source).not.toHaveProperty("revisionId");
});

test("forward event reader validates the seed cursor before native delegation", async () => {
  setForwardNativeResponse(forwardPage([]));
  for (const after of ["", "00", "01", "-1", "+1", "9223372036854775808"]) {
    await expect(
      readConnectorEvents(connection, "account-a", after, 10),
    ).rejects.toThrow("Invalid local connector cursor");
  }
  await expect(readConnectorEvents(connection, "", "0", 10)).rejects.toThrow();
  for (const limit of [0, 1.5, 101]) {
    await expect(
      readConnectorEvents(connection, "account-a", "0", limit),
    ).rejects.toThrow("Invalid local connector page limit");
  }
  expect(nativeState.forwardCalls).toEqual([]);
});

test("forward event reader sends exact scoped args and compares large sequences as strings", async () => {
  for (const after of ["0", "9223372036854775807"]) {
    setForwardNativeResponse(forwardPage([]));
    const page = await readConnectorEvents(connection, "account-a", after, 10);
    expect(page.events).toEqual([]);
    expect(page.next).toBeUndefined();
    expect(nativeState.forwardCalls).toEqual([
      {
        network: "whatsapp",
        connectionId: "connection-a",
        generation: "generation-a",
        accountId: "account-a",
        after,
        limit: 10,
      },
    ]);
  }

  const events = [
    messageEvent("9"),
    messageEvent("10"),
    messageEvent("9007199254740993"),
    messageEvent("9223372036854775807"),
  ];
  setForwardNativeResponse(
    forwardPage(events, { next: "9223372036854775807" }),
  );
  const page = await readConnectorEvents(connection, "account-a", "8", 4);
  expect(
    page.events.map((event: r<LocalConnectorEvent>) => event.sequence),
  ).toEqual(["9", "10", "9007199254740993", "9223372036854775807"]);
  expect(page.next).toBe("9223372036854775807");
});

test("forward event reader requires exact nonempty continuation and no empty continuation", async () => {
  for (const response of [
    forwardPage([messageEvent("8")]),
    forwardPage([messageEvent("8")], { next: "7" }),
    forwardPage([], { next: "1" }),
  ]) {
    setForwardNativeResponse(response);
    await expect(
      readConnectorEvents(connection, "account-a", "7", 2),
    ).rejects.toThrow("Local connector returned a foreign event page");
  }

  setForwardNativeResponse(
    forwardPage([messageEvent("8"), messageEvent("9")], { next: "9" }),
  );
  await expect(
    readConnectorEvents(connection, "account-a", "7", 1),
  ).rejects.toThrow();
});

test("forward event reader validates int64 sequence order while allowing gaps", async () => {
  const invalidCases: { after: string; page: LocalEventPage }[] = [
    {
      after: "8",
      page: forwardPage([messageEvent("9223372036854775808")], {
        next: "9223372036854775808",
      }),
    },
    {
      after: "8",
      page: forwardPage([messageEvent("9"), messageEvent("9")], {
        next: "9",
      }),
    },
    {
      after: "9",
      page: forwardPage([messageEvent("10"), messageEvent("9")], {
        next: "9",
      }),
    },
    { after: "9", page: forwardPage([messageEvent("9")], { next: "9" }) },
    { after: "9", page: forwardPage([messageEvent("8")], { next: "8" }) },
  ];
  for (const item of invalidCases) {
    setForwardNativeResponse(item.page);
    await expect(
      readConnectorEvents(connection, "account-a", item.after, 2),
    ).rejects.toThrow();
  }
  for (const sequence of ["0", "01"]) {
    setForwardNativeRawResponse(
      JSON.stringify({
        ...forwardPage([]),
        events: [{ ...messageEvent("1"), sequence }],
        next: sequence,
      }),
    );
    await expect(
      readConnectorEvents(connection, "account-a", "0", 1),
    ).rejects.toThrow();
  }

  setForwardNativeResponse(
    forwardPage([messageEvent("11"), messageEvent("20")], { next: "20" }),
  );
  const page = await readConnectorEvents(connection, "account-a", "9", 2);
  expect(
    page.events.map((event: r<LocalConnectorEvent>) => event.sequence),
  ).toEqual(["11", "20"]);
});

test("forward event reader rejects malformed and foreign page envelopes", async () => {
  const valid = forwardPage([]);
  for (const response of [
    "not-json",
    JSON.stringify({ ...valid, unexpected: true }),
    JSON.stringify({ ...valid, connectionId: "connection-b" }),
    JSON.stringify({ ...valid, generation: "generation-b" }),
  ]) {
    setForwardNativeRawResponse(response);
    await expect(
      readConnectorEvents(connection, "account-a", "0", 10),
    ).rejects.toThrow();
    expect(nativeState.forwardCalls).toHaveLength(1);
  }
});

/* Keep the page envelope valid so each case reaches event-scope validation. */
test("forward event reader checks scoped event variants and preserves edit revision IDs", async () => {
  const historyCoverage: Extract<
    LocalConnectorEvent,
    { kind: "history_coverage" }
  > = {
    version: 1,
    kind: "history_coverage",
    sequence: "4",
    connectionId: connection.connectionId,
    generation: connection.generation,
    chat: {
      network: "whatsapp",
      accountId: "account-a",
      conversationId: "chat-a",
    },
    status: "paging",
  };
  const loginProgress: Extract<
    LocalConnectorEvent,
    { kind: "login_progress" }
  > = {
    version: 1,
    kind: "login_progress",
    sequence: "5",
    connectionId: connection.connectionId,
    generation: connection.generation,
    network: "whatsapp",
    stage: "linked",
  };
  const connectionStatus: Extract<
    LocalConnectorEvent,
    { kind: "connection_status" }
  > = {
    version: 1,
    kind: "connection_status",
    sequence: "6",
    connectionId: connection.connectionId,
    generation: connection.generation,
    network: "whatsapp",
    status: "connected",
  };
  const events: LocalConnectorEvent[] = [
    messageEvent("1"),
    editEvent("2", "account-a", "whatsapp", "edit"),
    editEvent("3", "account-a", "whatsapp", "delete"),
    historyCoverage,
    loginProgress,
    connectionStatus,
    {
      version: 1,
      kind: "command_status",
      sequence: "7",
      connectionId: connection.connectionId,
      generation: connection.generation,
      commandId: "command-a",
      status: "source_confirmed",
    },
  ];
  setForwardNativeResponse(forwardPage(events, { next: "7" }));
  const page = await readConnectorEvents(connection, "account-a", "0", 7);
  expect(page.events[1]?.kind).toBe("message_changed");
  if (page.events[1]?.kind !== "message_changed")
    throw new Error("Expected edit event");
  expect(page.events[1].source.revisionId).toBe("revision-2");
  expect(page.events[2]?.kind).toBe("message_changed");
  if (page.events[2]?.kind !== "message_changed")
    throw new Error("Expected delete event");
  expect(page.events[2].source.revisionId).toBe("revision-3");

  const invalidEvents: LocalConnectorEvent[] = [
    messageEvent("1", {
      source: {
        chat: {
          network: "instagram",
          accountId: "account-a",
          conversationId: "chat-a",
        },
        messageId: "message-1",
      },
    }),
    messageEvent("1", {
      source: {
        chat: {
          network: "whatsapp",
          accountId: "account-b",
          conversationId: "chat-a",
        },
        messageId: "message-1",
      },
    }),
    editEvent("1", "account-a", "instagram", "edit"),
    editEvent("1", "account-b", "whatsapp", "edit"),
    editEvent("1", "account-a", "instagram", "delete"),
    editEvent("1", "account-b", "whatsapp", "delete"),
    {
      ...historyCoverage,
      chat: {
        network: "instagram",
        accountId: "account-a",
        conversationId: "chat-a",
      },
    },
    {
      ...historyCoverage,
      chat: {
        network: "whatsapp",
        accountId: "account-b",
        conversationId: "chat-a",
      },
    },
    { ...loginProgress, network: "instagram" },
    { ...connectionStatus, network: "instagram" },
  ];
  for (const event of invalidEvents) {
    setForwardNativeResponse(forwardPage([event], { next: event.sequence }));
    await expect(
      readConnectorEvents(connection, "account-a", "0", 1),
    ).rejects.toThrow();
  }

  for (const event of events) {
    setForwardNativeResponse(
      forwardPage([{ ...event, connectionId: "connection-b" }], {
        next: event.sequence,
      }),
    );
    await expect(
      readConnectorEvents(connection, "account-a", "0", 1),
    ).rejects.toThrow();
    setForwardNativeResponse(
      forwardPage([{ ...event, generation: "generation-b" }], {
        next: event.sequence,
      }),
    );
    await expect(
      readConnectorEvents(connection, "account-a", "0", 1),
    ).rejects.toThrow();
  }
});

test("forward event reader accepts a whole-message deletion without edit metadata", async () => {
  const deletion = deleteEvent("4");
  setForwardNativeResponse(
    forwardPage([deletion], { next: deletion.sequence }),
  );

  const page = await readConnectorEvents(connection, "account-a", "0", 1);

  expect(page.events).toEqual([deletion]);
  const event = page.events[0];
  if (event?.kind !== "message_changed")
    throw new Error("Expected message deletion observation");
  expect(event.change).toBe("delete");
  expect(event.source).toEqual(deletion.source);
  expect(event).not.toHaveProperty("text");
  expect(event.source).not.toHaveProperty("partId");
  expect(event.source).not.toHaveProperty("revisionId");
});
