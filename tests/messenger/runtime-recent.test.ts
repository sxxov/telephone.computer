import { expect, mock, test } from "bun:test";

import type {
  LocalConnection,
  LocalConnectorEvent,
  LocalRecentEventPage,
} from "../../packages/contracts/src/connector.js";
import { LocalRecentEventPage as LocalRecentEventPageSchema } from "../../packages/contracts/src/connector.js";

type RecentEvent = Extract<LocalConnectorEvent, { kind: "message" }>;

type NativeCall = {
  network: string;
  connectionId: string;
  generation: string;
  accountId: string;
  before: string;
  limit: number;
};

const nativeState: { calls: NativeCall[]; response: string } = {
  calls: [],
  response: "",
};

mock.module("../../messenger/modules/connector-runtime", () => ({
  ConnectorRuntime: {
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
}));

const { readRecentConnectorEvents } =
  await import("../../messenger/src/connectors/runtime.js");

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
