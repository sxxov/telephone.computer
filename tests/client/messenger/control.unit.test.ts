import "./expo-fetch-mock.js";

import { expect, test } from "bun:test";

const { createPaidGroup } =
  await import("../../../packages/client/messenger/src/data/control.js");

test("group creation sends one scoped cookie and reuses exact retry body", async () => {
  const previousFetch = globalThis.fetch;
  const sent: { url: string; cookie: string | null; body: string }[] = [];
  globalThis.fetch = Object.assign(
    async (
      input: r<RequestInfo | URL>,
      init?: r<RequestInit>,
    ): Promise<Response> => {
      // native Headers takes a mutable HeadersInit and copies it; this avoids making a mutable copy only for typing
      const w = init as wr.unsafe<typeof init>;
      const headers = new Headers(w?.headers);
      sent.push({
        url: String(input),
        cookie: headers.get("Cookie"),
        body: String(init?.body),
      });
      return Response.json(
        {
          kind: sent.length === 1 ? "created" : "existing",
          groupId: "group-a",
          status: "provisioning",
          tenantOperationId: "tenant-operation-a",
        },
        { status: sent.length === 1 ? 201 : 200 },
      );
    },
    { preconnect: previousFetch.preconnect },
  );
  try {
    const client = { getCookie: async () => "session=synthetic" };
    const intent = { operationId: "create-a", name: "Friends" };
    const first = await createPaidGroup(
      client,
      "https://control.example.test",
      intent,
      new AbortController().signal,
      () => true,
    );
    const retry = await createPaidGroup(
      client,
      "https://control.example.test",
      intent,
      new AbortController().signal,
      () => true,
    );
    expect(first?.kind).toBe("created");
    expect(retry?.kind).toBe("existing");
    expect(sent).toEqual([
      {
        url: "https://control.example.test/v1/groups",
        cookie: "session=synthetic",
        body: JSON.stringify(intent),
      },
      {
        url: "https://control.example.test/v1/groups",
        cookie: "session=synthetic",
        body: JSON.stringify(intent),
      },
    ]);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("cancelled session cannot dispatch a saved creation intent", async () => {
  const previousFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = Object.assign(
    async (): Promise<Response> => {
      fetchCalls++;
      throw new Error("A cancelled request must not dispatch");
    },
    { preconnect: previousFetch.preconnect },
  );
  try {
    const controller = new AbortController();
    const client = {
      getCookie: async () => {
        controller.abort();
        return "session=former-user";
      },
    };
    await expect(
      createPaidGroup(
        client,
        "https://control.example.test",
        { operationId: "create-a", name: "Friends" },
        controller.signal,
        () => true,
      ),
    ).rejects.toThrow("Control request cancelled");
    expect(fetchCalls).toBe(0);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("identity change during cookie retrieval blocks former-user dispatch", async () => {
  const previousFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = Object.assign(
    async (): Promise<Response> => {
      fetchCalls++;
      throw new Error("A former-user request must not dispatch");
    },
    { preconnect: previousFetch.preconnect },
  );
  try {
    let current = true;
    const client = {
      getCookie: async () => {
        current = false;
        return "session=next-user";
      },
    };
    await expect(
      createPaidGroup(
        client,
        "https://control.example.test",
        { operationId: "create-a", name: "Friends" },
        new AbortController().signal,
        () => current,
      ),
    ).rejects.toThrow("Control request cancelled");
    expect(fetchCalls).toBe(0);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("identity change after server receipt hides the former-user result", async () => {
  const previousFetch = globalThis.fetch;
  let current = true;
  globalThis.fetch = Object.assign(
    async (): Promise<Response> => {
      current = false;
      return Response.json(
        {
          kind: "created",
          groupId: "group-a",
          status: "provisioning",
          tenantOperationId: "tenant-operation-a",
        },
        { status: 201 },
      );
    },
    { preconnect: previousFetch.preconnect },
  );
  try {
    await expect(
      createPaidGroup(
        { getCookie: async () => "session=former-user" },
        "https://control.example.test",
        { operationId: "create-a", name: "Friends" },
        new AbortController().signal,
        () => current,
      ),
    ).rejects.toThrow("Control request cancelled");
  } finally {
    globalThis.fetch = previousFetch;
  }
});
