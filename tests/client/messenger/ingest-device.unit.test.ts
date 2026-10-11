import "./expo-fetch-mock.js";

import { expect, test } from "bun:test";

import type { CookieClient } from "../../../packages/client/messenger/src/data/control.js";

const { registerIngestDevice } =
  await import("../../../packages/client/messenger/src/data/control.js");

type FetchCall = {
  url: string;
  method: string;
  body: string | null;
  cookie: string | null;
  credentials: RequestCredentials | undefined;
  redirect: RequestRedirect | undefined;
  signal: AbortSignal | null | undefined;
};

function installFetch(respond: r<(call: r<FetchCall>) => Promise<Response>>): {
  calls: FetchCall[];
  restore: () => void;
} {
  const previousFetch = globalThis.fetch;
  const calls: FetchCall[] = [];
  globalThis.fetch = Object.assign(
    async (
      input: r<RequestInfo | URL>,
      init?: re<RequestInit>,
    ): Promise<Response> => {
      const headers = new Headers(init?.headers);
      const call: FetchCall = {
        url: String(input),
        method: init?.method ?? "GET",
        body: init?.body === undefined ? null : String(init.body),
        cookie: headers.get("Cookie"),
        credentials: init?.credentials,
        redirect: init?.redirect,
        signal: init?.signal,
      };
      calls.push(call);
      return respond(call);
    },
    { preconnect: previousFetch.preconnect },
  );
  return { calls, restore: () => (globalThis.fetch = previousFetch) };
}

const current = (): boolean => true;

test("device registration snapshots its input and sends only the scoped cookie", async () => {
  let signalCookieRead!: () => void;
  const cookieRead = new Promise<void>(
    (resolve: r<(value?: r<void | PromiseLike<void>>) => void>) => {
      signalCookieRead = resolve;
    },
  );
  let releaseCookie!: (value: r<string | PromiseLike<string>>) => void;
  const cookieResult = new Promise<string>(
    (resolve: r<(value: r<string | PromiseLike<string>>) => void>) => {
      releaseCookie = resolve;
    },
  );
  const client: CookieClient = {
    getCookie: async () => {
      signalCookieRead();
      return cookieResult;
    },
  };
  const registration = {
    installationId: "installation-original",
    registrationId: "registration-original",
  };
  const fetchStub = installFetch(async () =>
    Response.json(
      { kind: "registered", registrationId: "registration-original" },
      { status: 200 },
    ),
  );
  try {
    const pending = registerIngestDevice(
      client,
      "https://control.example.test",
      registration,
      new AbortController().signal,
      current,
    );
    await cookieRead;
    registration.installationId = "installation-next-user";
    registration.registrationId = "registration-next-user";
    releaseCookie("session=synthetic");

    await expect(pending).resolves.toEqual({
      kind: "registered",
      registrationId: "registration-original",
    });
    expect(fetchStub.calls).toEqual([
      {
        url: "https://control.example.test/v1/ingest/devices",
        method: "POST",
        body: JSON.stringify({
          installationId: "installation-original",
          registrationId: "registration-original",
        }),
        cookie: "session=synthetic",
        credentials: "omit",
        redirect: "error",
        signal: expect.any(AbortSignal),
      },
    ]);
  } finally {
    fetchStub.restore();
  }
});

test("device registration accepts a loopback HTTP origin and rejects unsafe origins before cookie access", async () => {
  const fetchStub = installFetch(async () =>
    Response.json(
      { kind: "registered", registrationId: "registration-local" },
      { status: 200 },
    ),
  );
  let cookieCalls = 0;
  const client: CookieClient = {
    getCookie: async () => {
      cookieCalls++;
      return "session=synthetic";
    },
  };
  try {
    await expect(
      registerIngestDevice(
        client,
        "http://127.0.0.1:3210",
        { installationId: "installation-local" },
        new AbortController().signal,
        current,
      ),
    ).resolves.toEqual({
      kind: "registered",
      registrationId: "registration-local",
    });
    expect(fetchStub.calls[0]?.url).toBe(
      "http://127.0.0.1:3210/v1/ingest/devices",
    );

    for (const origin of [
      "http://control.example.test",
      "https://control.example.test/path",
      "https://user:password@control.example.test",
      "https://control.example.test?next=other",
      "file:///tmp/control",
    ]) {
      await expect(
        registerIngestDevice(
          client,
          origin,
          { installationId: "installation-local" },
          new AbortController().signal,
          current,
        ),
      ).rejects.toThrow();
    }
    expect(cookieCalls).toBe(1);
    expect(fetchStub.calls).toHaveLength(1);
  } finally {
    fetchStub.restore();
  }
});

test("device registration accepts only exact status and contract pairs", async () => {
  const responses = [
    Response.json(
      { kind: "registered", registrationId: "registration-a" },
      { status: 200 },
    ),
    Response.json({ kind: "registration_conflict" }, { status: 409 }),
    Response.json({ error: "unauthorized" }, { status: 401 }),
    Response.json({ error: "invalid_body" }, { status: 400 }),
    Response.json({ kind: "registration_conflict" }, { status: 200 }),
  ];
  let responseIndex = 0;
  const fetchStub = installFetch(async () => {
    const response = responses[responseIndex];
    responseIndex++;
    if (response === undefined) throw new Error("Unexpected fetch call");
    return response;
  });
  try {
    const request = (): Promise<unknown> =>
      registerIngestDevice(
        { getCookie: async () => "session=synthetic" },
        "https://control.example.test",
        { installationId: "installation-a" },
        new AbortController().signal,
        current,
      );

    await expect(request()).resolves.toEqual({
      kind: "registered",
      registrationId: "registration-a",
    });
    await expect(request()).resolves.toEqual({ kind: "registration_conflict" });
    await expect(request()).resolves.toEqual({ kind: "unauthorized" });
    await expect(request()).rejects.toThrow();
    await expect(request()).rejects.toThrow();
    expect(fetchStub.calls).toHaveLength(5);
  } finally {
    fetchStub.restore();
  }
});

test("device registration checks currentness on both sides of fetch", async () => {
  const controller = new AbortController();
  let stillCurrent = true;
  let fetchCalls = 0;
  const beforeFetch = installFetch(async () => {
    fetchCalls++;
    throw new Error("A stale registration must not dispatch");
  });
  try {
    await expect(
      registerIngestDevice(
        {
          getCookie: async () => {
            stillCurrent = false;
            return "session=former-user";
          },
        },
        "https://control.example.test",
        { installationId: "installation-a" },
        controller.signal,
        () => stillCurrent,
      ),
    ).rejects.toThrow("Control request cancelled");
    expect(fetchCalls).toBe(0);
  } finally {
    beforeFetch.restore();
  }

  let jsonCalls = 0;
  const response = Response.json(
    { kind: "registered", registrationId: "registration-a" },
    { status: 200 },
  );
  Object.defineProperty(response, "json", {
    value: async () => {
      jsonCalls++;
      return { kind: "registered", registrationId: "registration-a" };
    },
  });
  const afterFetch = installFetch(async () => {
    stillCurrent = false;
    return response;
  });
  try {
    stillCurrent = true;
    await expect(
      registerIngestDevice(
        { getCookie: async () => "session=synthetic" },
        "https://control.example.test",
        { installationId: "installation-a" },
        controller.signal,
        () => stillCurrent,
      ),
    ).rejects.toThrow("Control request cancelled");
    expect(afterFetch.calls).toHaveLength(1);
    expect(jsonCalls).toBe(0);
  } finally {
    afterFetch.restore();
  }
});

test("device registration hides a response if cancellation or owner change occurs while parsing", async () => {
  for (const mode of ["cancel", "owner-change"] as const) {
    let signalJsonRead!: () => void;
    const jsonRead = new Promise<void>(
      (resolve: r<(value?: r<void | PromiseLike<void>>) => void>) => {
        signalJsonRead = resolve;
      },
    );
    let releaseJson!: () => void;
    const jsonResult = new Promise<void>(
      (resolve: r<(value?: r<void | PromiseLike<void>>) => void>) => {
        releaseJson = resolve;
      },
    );
    const response = Response.json(
      { kind: "registered", registrationId: "registration-a" },
      { status: 200 },
    );
    Object.defineProperty(response, "json", {
      value: async () => {
        signalJsonRead();
        await jsonResult;
        return { kind: "registered", registrationId: "registration-a" };
      },
    });
    const fetchStub = installFetch(async () => response);
    const controller = new AbortController();
    let stillCurrent = true;
    try {
      const pending = registerIngestDevice(
        { getCookie: async () => "session=synthetic" },
        "https://control.example.test",
        { installationId: "installation-a" },
        controller.signal,
        () => stillCurrent,
      );
      await jsonRead;
      if (mode === "cancel") controller.abort();
      else stillCurrent = false;
      releaseJson();
      await expect(pending).rejects.toThrow("Control request cancelled");
      expect(fetchStub.calls).toHaveLength(1);
    } finally {
      fetchStub.restore();
    }
  }
});
