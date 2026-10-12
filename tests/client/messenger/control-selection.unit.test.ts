import "./expo-fetch-mock.js";

import { expect, test } from "bun:test";

import {
  canonicalChatKey,
  type CanonicalChatRef,
} from "@common/contracts/source";
import { type CookieClient } from "../../../packages/client/messenger/src/data/control.js";
import type { ChatSelectionPage } from "@common/contracts/control";

const { changeChatSelection, readChatSelectionPage, registerChatBindings } =
  await import("../../../packages/client/messenger/src/data/control.js");

const page = {
  mode: "explicit",
  revision: 3,
  access_revision: 8,
  items: [
    {
      chat_key: canonicalChatKey({
        network: "whatsapp",
        accountId: "account-a",
        conversationId: "chat-a",
      }),
      active: 1,
      network: "whatsapp",
      account_id: "account-a",
      realm_id: null,
      conversation_id: "chat-a",
    },
  ],
  next: "10000000-0000-4000-8000-000000000001",
} satisfies ChatSelectionPage;

type FetchCall = { url: string; method: string; cookie: string | null };

function stubFetch(
  responses: r<readonly Response[]>,
  afterResponse?: r<() => void>,
): {
  calls: FetchCall[];
  restore: () => void;
} {
  const previousFetch = globalThis.fetch;
  const calls: Array<{ url: string; method: string; cookie: string | null }> =
    [];
  let responseIndex = 0;
  globalThis.fetch = Object.assign(
    async (
      input: r<RequestInfo | URL>,
      init?: r<RequestInit>,
    ): Promise<Response> => {
      // native Headers takes a mutable HeadersInit and copies it; this avoids making a mutable copy only for typing
      const w = init as wr.unsafe<typeof init>;
      const headers = new Headers(w?.headers);
      calls.push({
        url: String(input),
        method: init?.method ?? "GET",
        cookie: headers.get("Cookie"),
      });
      const response = responses[responseIndex];
      responseIndex++;
      if (response === undefined) throw new Error("Unexpected fetch call");
      afterResponse?.();
      return response;
    },
    { preconnect: previousFetch.preconnect },
  );
  return { calls, restore: () => (globalThis.fetch = previousFetch) };
}

const client: CookieClient = { getCookie: async () => "session=synthetic" };
const current = (): boolean => true;

test("selection data client validates page and finite read outcomes", async () => {
  const fetchStub = stubFetch([
    Response.json(page),
    Response.json({ error: "unauthorized" }, { status: 401 }),
    Response.json({ error: "forbidden" }, { status: 403 }),
    Response.json({ error: "access_changed" }, { status: 409 }),
    Response.json({ ...page, unexpected: true }),
  ]);
  try {
    const first = await readChatSelectionPage(
      client,
      "https://control.example.test",
      "group/a",
      "10000000-0000-4000-8000-000000000001",
      new AbortController().signal,
      current,
    );
    expect(first).toEqual({ kind: "page" as const, page });
    await expect(
      readChatSelectionPage(
        client,
        "https://control.example.test",
        "group/a",
        null,
        new AbortController().signal,
        current,
      ),
    ).resolves.toEqual({ kind: "unauthorized" });
    await expect(
      readChatSelectionPage(
        client,
        "https://control.example.test",
        "group/a",
        null,
        new AbortController().signal,
        current,
      ),
    ).resolves.toEqual({ kind: "forbidden" });
    await expect(
      readChatSelectionPage(
        client,
        "https://control.example.test",
        "group/a",
        null,
        new AbortController().signal,
        current,
      ),
    ).resolves.toEqual({ kind: "access_changed" });
    // Responses are read leniently (AP-11): an added field does not break the page.
    await expect(
      readChatSelectionPage(
        client,
        "https://control.example.test",
        "group/a",
        null,
        new AbortController().signal,
        current,
      ),
    ).resolves.toMatchObject({ kind: "page", page: { items: page.items } });
    expect(fetchStub.calls[0]).toEqual({
      url: "https://control.example.test/v1/groups/group%2Fa/selection?limit=50&after=10000000-0000-4000-8000-000000000001",
      method: "GET",
      cookie: "session=synthetic",
    });
  } finally {
    fetchStub.restore();
  }
});

test("selection reader accepts canonical chat-key echoes with and without a realm", async () => {
  const noRealm: CanonicalChatRef = {
    network: "whatsapp" as const,
    accountId: "account-a",
    conversationId: "chat-a",
  };
  const realm = { ...noRealm, realmId: "realm-a" };
  for (const chat of [noRealm, realm]) {
    const responsePage = {
      ...page,
      items: [
        {
          ...page.items[0]!,
          chat_key: canonicalChatKey(chat),
          network: chat.network,
          account_id: chat.accountId,
          realm_id: chat.realmId ?? null,
          conversation_id: chat.conversationId,
        },
      ],
    } satisfies ChatSelectionPage;
    const fetchStub = stubFetch([Response.json(responsePage)]);
    try {
      await expect(
        readChatSelectionPage(
          client,
          "https://control.example.test",
          "group-a",
          null,
          new AbortController().signal,
          current,
        ),
      ).resolves.toEqual({ kind: "page", page: responsePage });
    } finally {
      fetchStub.restore();
    }
  }
});

test("selection reader rejects mismatched chat-key echoes without exposing row contents", async () => {
  const mismatchedItems = [
    { ...page.items[0]!, network: "instagram" as const },
    { ...page.items[0]!, account_id: "account-b" },
    { ...page.items[0]!, realm_id: "realm-a" },
    { ...page.items[0]!, conversation_id: "chat-b" },
  ];
  for (const item of mismatchedItems) {
    const fetchStub = stubFetch([
      Response.json({ ...page, items: [item] } satisfies ChatSelectionPage),
    ]);
    try {
      let errorMessage = "";
      try {
        await readChatSelectionPage(
          client,
          "https://control.example.test",
          "group-a",
          null,
          new AbortController().signal,
          current,
        );
      } catch (error: unknown) {
        if (!(error instanceof Error)) throw error;
        errorMessage = error.message;
      }
      expect(errorMessage).toBe("Control selection chat identity mismatch");
    } finally {
      fetchStub.restore();
    }
  }
});

test("registration and selection writes enforce status and schema pairs", async () => {
  const fetchStub = stubFetch([
    Response.json({ kind: "registered" }, { status: 200 }),
    Response.json({ kind: "entitlement_required" }, { status: 403 }),
    Response.json({ error: "unauthorized" }, { status: 401 }),
    Response.json({ kind: "changed", revision: 4 }, { status: 200 }),
    Response.json({ kind: "not_authorized" }, { status: 403 }),
    Response.json({ kind: "revision_conflict" }, { status: 409 }),
    Response.json({ kind: "unknown_chat" }, { status: 400 }),
    Response.json({ kind: "changed", revision: 4 }, { status: 409 }),
  ]);
  try {
    const signal = new AbortController().signal;
    const registration = { chats: [] };
    await expect(
      registerChatBindings(
        client,
        "https://control.example.test",
        registration,
        signal,
        current,
      ),
    ).resolves.toEqual({ kind: "registered" });
    await expect(
      registerChatBindings(
        client,
        "https://control.example.test",
        registration,
        signal,
        current,
      ),
    ).resolves.toEqual({ kind: "entitlement_required" });
    await expect(
      registerChatBindings(
        client,
        "https://control.example.test",
        registration,
        signal,
        current,
      ),
    ).resolves.toEqual({ kind: "unauthorized" });

    const intent = {
      operationId: "selection-operation-a",
      expectedRevision: 3,
      mode: "explicit" as const,
      add: [],
      remove: [],
    };
    for (const expected of [
      { kind: "changed", revision: 4 },
      { kind: "not_authorized" },
      { kind: "revision_conflict" },
      { kind: "unknown_chat" },
    ] as const) {
      await expect(
        changeChatSelection(
          client,
          "https://control.example.test",
          "group-a",
          intent,
          signal,
          current,
        ),
      ).resolves.toEqual(expected);
    }
    await expect(
      changeChatSelection(
        client,
        "https://control.example.test",
        "group-a",
        intent,
        signal,
        current,
      ),
    ).rejects.toThrow("Control selection response mismatch");
    expect(
      fetchStub.calls.slice(0, 3).map((call: r<FetchCall>) => call.method),
    ).toEqual(["POST", "POST", "POST"]);
    expect(
      fetchStub.calls.slice(3).map((call: r<FetchCall>) => call.method),
    ).toEqual(["PATCH", "PATCH", "PATCH", "PATCH", "PATCH"]);
  } finally {
    fetchStub.restore();
  }
});

test("selection requests stop before fetch and hide results after session change", async () => {
  const operations: Array<
    (client: r<CookieClient>, isCurrent: r<() => boolean>) => Promise<unknown>
  > = [
    (selectedClient: r<CookieClient>, isCurrent: r<() => boolean>) =>
      readChatSelectionPage(
        selectedClient,
        "https://control.example.test",
        "group-a",
        null,
        new AbortController().signal,
        isCurrent,
      ),
    (selectedClient: r<CookieClient>, isCurrent: r<() => boolean>) =>
      registerChatBindings(
        selectedClient,
        "https://control.example.test",
        { chats: [] },
        new AbortController().signal,
        isCurrent,
      ),
    (selectedClient: r<CookieClient>, isCurrent: r<() => boolean>) =>
      changeChatSelection(
        selectedClient,
        "https://control.example.test",
        "group-a",
        { operationId: "selection-operation-a", expectedRevision: 0 },
        new AbortController().signal,
        isCurrent,
      ),
  ];

  const preflight = stubFetch([]);
  try {
    for (const operation of operations) {
      let stillCurrent = true;
      const changingClient: CookieClient = {
        getCookie: async () => {
          stillCurrent = false;
          return "session=changed";
        },
      };
      await expect(
        operation(changingClient, () => stillCurrent),
      ).rejects.toThrow("Control request cancelled");
    }
    expect(preflight.calls).toEqual([]);
  } finally {
    preflight.restore();
  }

  let stillCurrentAfterFetch = true;
  const postflight = stubFetch(
    [
      Response.json(page),
      Response.json({ kind: "registered" }),
      Response.json({ kind: "changed", revision: 1 }),
    ],
    () => (stillCurrentAfterFetch = false),
  );
  try {
    for (const operation of operations) {
      stillCurrentAfterFetch = true;
      await expect(
        operation(client, () => stillCurrentAfterFetch),
      ).rejects.toThrow("Control request cancelled");
    }
    expect(postflight.calls).toHaveLength(3);
  } finally {
    postflight.restore();
  }
});
