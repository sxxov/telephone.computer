import "./expo-fetch-mock.js";

import { expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";

import type {
  LocalConnection,
  LocalPaidPreparationResult,
  LocalPaidUploadResult,
  LocalPaidUploadTransport,
} from "../../packages/contracts/src/connector.js";
import { ReadCommonSuggestion } from "../../packages/contracts/src/observed-work.js";
import type {
  AcceptedPaidChatTerminal,
  LookupIngestTerminal,
} from "../../packages/contracts/src/observed-work.js";

const repository = fileURLToPath(new URL("../../", import.meta.url));
type NativeListArgs = [string, string, string, string, string, string, number];
type NativeRecordArgs = [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];
type NativeUploadArgs = [string, string, string, string, string, string];
const nativeState: {
  listArgs: NativeListArgs[];
  listRaw: string;
  recordArgs: NativeRecordArgs[];
  uploadArgs: NativeUploadArgs[];
  uploadRaw: string;
} = {
  listArgs: [],
  listRaw: "[]",
  recordArgs: [],
  uploadArgs: [],
  uploadRaw: "{}",
};

mock.module("../../messenger/modules/connector-runtime", () => ({
  ConnectorRuntime: {
    async readPaidChatUpload(
      connectionId: r<string>,
      generation: r<string>,
      encodedScope: r<string>,
      windowId: r<string>,
      subsetAfter: r<string>,
      encodedTransport: r<string>,
    ): Promise<string> {
      nativeState.uploadArgs.push([
        connectionId,
        generation,
        encodedScope,
        windowId,
        subsetAfter,
        encodedTransport,
      ]);
      return nativeState.uploadRaw;
    },
    async listPendingPaidChatTerminals(
      connectionId: r<string>,
      generation: r<string>,
      controlOrigin: r<string>,
      actorId: r<string>,
      installationId: r<string>,
      afterBatchId: r<string>,
      limit: r<number>,
    ): Promise<string> {
      const args: NativeListArgs = [
        connectionId,
        generation,
        controlOrigin,
        actorId,
        installationId,
        afterBatchId,
        limit,
      ];
      nativeState.listArgs.push(args);
      return nativeState.listRaw;
    },
    async recordPaidChatTerminal(
      connectionId: r<string>,
      generation: r<string>,
      controlOrigin: r<string>,
      actorId: r<string>,
      installationId: r<string>,
      encodedLookup: r<string>,
      encodedTerminal: r<string>,
    ): Promise<void> {
      const args: NativeRecordArgs = [
        connectionId,
        generation,
        controlOrigin,
        actorId,
        installationId,
        encodedLookup,
        encodedTerminal,
      ];
      nativeState.recordArgs.push(args);
    },
  },
}));

const { listPendingPaidChatTerminals, recordPaidChatTerminal } =
  await import("../../messenger/src/connectors/runtime.js");
const { readPaidChatUpload } =
  await import("../../messenger/src/connectors/runtime.js");
const { lookupIngestTerminal, readCommonSuggestion } =
  await import("../../messenger/src/data/control.js");

const connection: LocalConnection = {
  version: 1,
  network: "whatsapp",
  connectionId: "1".repeat(48),
  generation: "2".repeat(48),
};
const scope = {
  controlOrigin: "https://control.example.test",
  actorId: "actor-a",
  installationId: "installation-a",
};
const localConnectionId = connection.connectionId;
const localGeneration = "3".repeat(48);
const linkEpoch = "4".repeat(48);
const hex = "a".repeat(64);

function lookup(batchId: string): LookupIngestTerminal {
  return {
    registrationId: "registration-a",
    sourceLinkId: "source-link-a",
    ownerConnectionId: "owner-connection-a",
    localConnectionId,
    connectionGeneration: localGeneration,
    linkEpoch,
    batchId,
    windowId: "1",
    windowIdentityDigest: hex,
    bodySha256: "b".repeat(64),
  };
}

const accepted: AcceptedPaidChatTerminal = {
  version: 1,
  kind: "committed",
  disposition: "complete_for_job",
  historyCoverage: "local_partial",
  lookupDigest: hex,
  bindingDigest: "b".repeat(64),
  observationCount: 1,
  memberDigest: "c".repeat(64),
  candidateId: "d".repeat(64),
  candidateDigest: "e".repeat(64),
  acceptanceId: "f".repeat(64),
  acceptanceDigest: "0".repeat(64),
  acceptedAt: "2026-10-03T00:00:00.000Z",
};

function resetNative(raw: string): void {
  nativeState.listArgs = [];
  nativeState.listRaw = raw;
  nativeState.recordArgs = [];
  nativeState.uploadArgs = [];
  nativeState.uploadRaw = raw;
}

const preparation: Exclude<LocalPaidPreparationResult, { kind: "empty" }> = {
  version: 1,
  kind: "prepared",
  connectionId: connection.connectionId,
  generation: connection.generation,
  scope: {
    version: 1,
    controlOrigin: scope.controlOrigin,
    actorId: scope.actorId,
    installationId: scope.installationId,
    registrationId: "registration-a",
    sourceLinkId: "source-link-a",
    ownerConnectionId: "owner-connection-a",
    connectionId: connection.connectionId,
    network: "whatsapp",
    accountId: "account-a",
    linkEpoch,
    groupId: "group-a",
    portalId: "chat-a",
    accessRevision: 1,
    ruleRevision: 1,
    selectionMode: "explicit",
    assignmentId: "assignment-a",
    assignmentEpoch: 1,
  },
  scopeId: "1",
  cursorSequence: "3",
  continuation: { kind: "ready", subsetAfter: "0", unresolvedReceipts: false },
  window: {
    windowId: "1",
    afterSequence: "0",
    throughSequence: "3",
    count: 3,
    identityDigest: hex,
    selected: 2,
    deferred: 1,
  },
};

const uploadTransport: LocalPaidUploadTransport = {
  version: 1,
  sessionId: "session-a",
  reservationId: "reservation-a",
  grantId: "grant-a",
  socketId: "socket-a",
  leaseId: "lease-a",
  leaseGeneration: 1,
  workerFence: 3,
};

test("saved upload unresolved returns only its exact pending or changed-source reason", async () => {
  const base = {
    version: 1,
    connectionId: connection.connectionId,
    generation: connection.generation,
    scope: preparation.scope,
    scopeId: "1",
    windowId: "1",
    windowAfter: "0",
    windowThrough: "3",
    windowIdentityDigest: hex,
    subsetAfter: "0",
    kind: "saved_upload_unresolved",
  } as const;
  for (const reason of ["pending_receipt", "source_changed"] as const) {
    const expected = {
      ...base,
      reason,
    } satisfies Extract<
      LocalPaidUploadResult,
      { kind: "saved_upload_unresolved" }
    >;
    resetNative(JSON.stringify(expected));
    const result = await readPaidChatUpload(
      connection,
      preparation,
      "0",
      uploadTransport,
    );
    expect(result).toEqual(expected);
    expect(Object.keys(result).sort()).toEqual([
      "connectionId",
      "generation",
      "kind",
      "reason",
      "scope",
      "scopeId",
      "subsetAfter",
      "version",
      "windowAfter",
      "windowId",
      "windowIdentityDigest",
      "windowThrough",
    ]);
    expect(nativeState.uploadArgs).toHaveLength(1);
    expect(nativeState.uploadArgs[0]).toEqual([
      connection.connectionId,
      connection.generation,
      JSON.stringify(preparation.scope),
      "1",
      "0",
      JSON.stringify(uploadTransport),
    ]);
  }
  resetNative(
    JSON.stringify({ ...base, reason: "pending_receipt", rawText: "private" }),
  );
  await expect(
    readPaidChatUpload(connection, preparation, "0", uploadTransport),
  ).rejects.toThrow("Native upload result invalid");
  resetNative("{}");
  await expect(
    readPaidChatUpload(connection, preparation, "4", uploadTransport),
  ).rejects.toThrow("Paid upload scope unavailable");
  expect(nativeState.uploadArgs).toHaveLength(0);
});

test("observed control reads preserve source part and revision identity", async () => {
  const previousFetch = globalThis.fetch;
  const calls: {
    body: string;
    credentials: RequestCredentials | undefined;
    redirect: RequestRedirect | undefined;
  }[] = [];
  const request = ReadCommonSuggestion.assert({
    groupId: "group-a",
    ownerConnectionId: "owner-connection-a",
    source: {
      chat: {
        network: "whatsapp",
        accountId: "account-a",
        conversationId: "chat-a",
      },
      messageId: "message-a",
      partId: "part-a",
      revisionId: "revision-a",
    },
  });
  const lookupRequest = lookup("batch-a");
  globalThis.fetch = Object.assign(
    async (
      input: r<RequestInfo | URL>,
      init?: re<RequestInit>,
    ): Promise<Response> => {
      const body = String(init?.body);
      calls.push({
        body,
        credentials: init?.credentials,
        redirect: init?.redirect,
      });
      return Response.json(
        String(input).endsWith("suggestions/read")
          ? {
              kind: "ready",
              request,
              suggestionId: "suggestion-a",
              text: "Reply",
            }
          : {
              kind: "pending",
              batchId: lookupRequest.batchId,
              bodySha256: lookupRequest.bodySha256,
            },
      );
    },
    { preconnect: previousFetch.preconnect },
  );
  try {
    const client = { getCookie: async () => "session=current" };
    const signal = new AbortController().signal;
    expect(
      await readCommonSuggestion(
        client,
        scope.controlOrigin,
        request,
        signal,
        () => true,
      ),
    ).toMatchObject({ kind: "ready", suggestionId: "suggestion-a" });
    expect(
      await lookupIngestTerminal(
        client,
        scope.controlOrigin,
        lookupRequest,
        signal,
        () => true,
      ),
    ).toMatchObject({ kind: "pending", batchId: "batch-a" });
    expect(calls.map((call: r<(typeof calls)[number]>) => call.body)).toEqual([
      JSON.stringify(request),
      JSON.stringify(lookupRequest),
    ]);
    expect(calls).toEqual([
      {
        body: JSON.stringify(request),
        credentials: "omit",
        redirect: "error",
      },
      {
        body: JSON.stringify(lookupRequest),
        credentials: "omit",
        redirect: "error",
      },
    ]);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("observed reads reject changed source part or revision in their echo", async () => {
  const previousFetch = globalThis.fetch;
  let changedField: "partId" | "revisionId" = "partId";
  globalThis.fetch = Object.assign(
    async (): Promise<Response> =>
      Response.json({
        kind: "missing",
        request: {
          groupId: "group-a",
          ownerConnectionId: "owner-connection-a",
          source: {
            chat: {
              network: "whatsapp",
              accountId: "account-a",
              conversationId: "chat-a",
            },
            messageId: "message-a",
            partId: changedField === "partId" ? "different-part" : "part-a",
            revisionId:
              changedField === "revisionId"
                ? "different-revision"
                : "revision-a",
          },
        },
      }),
    { preconnect: previousFetch.preconnect },
  );
  try {
    for (changedField of ["partId", "revisionId"] as const) {
      await expect(
        readCommonSuggestion(
          { getCookie: async () => "session=current" },
          scope.controlOrigin,
          {
            groupId: "group-a",
            ownerConnectionId: "owner-connection-a",
            source: {
              chat: {
                network: "whatsapp",
                accountId: "account-a",
                conversationId: "chat-a",
              },
              messageId: "message-a",
              partId: "part-a",
              revisionId: "revision-a",
            },
          },
          new AbortController().signal,
          () => true,
        ),
      ).rejects.toThrow("Suggestion read identity changed");
    }
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("observed response body limit and changed session prevent dispatch", async () => {
  const previousFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = Object.assign(
    async (): Promise<Response> => {
      fetchCalls++;
      return new Response("x".repeat(4097));
    },
    { preconnect: previousFetch.preconnect },
  );
  try {
    await expect(
      readCommonSuggestion(
        { getCookie: async () => "session=current" },
        scope.controlOrigin,
        {
          groupId: "group-a",
          ownerConnectionId: "owner-connection-a",
          source: {
            chat: {
              network: "whatsapp",
              accountId: "account-a",
              conversationId: "chat-a",
            },
            messageId: "message-a",
          },
        },
        new AbortController().signal,
        () => true,
      ),
    ).rejects.toThrow("Control response exceeds bound");

    const controller = new AbortController();
    let current = true;
    await expect(
      readCommonSuggestion(
        {
          getCookie: async () => {
            current = false;
            return "session=next-user";
          },
        },
        scope.controlOrigin,
        {
          groupId: "group-a",
          ownerConnectionId: "owner-connection-a",
          source: {
            chat: {
              network: "whatsapp",
              accountId: "account-a",
              conversationId: "chat-a",
            },
            messageId: "message-a",
          },
        },
        controller.signal,
        () => current,
      ),
    ).rejects.toThrow("Control request cancelled");
    expect(fetchCalls).toBe(1);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("native terminal listing accepts saved generations and rejects invalid pages", async () => {
  const older = { ...lookup("batch-a"), connectionGeneration: "5".repeat(48) };
  resetNative(JSON.stringify([older]));
  expect(await listPendingPaidChatTerminals(connection, scope, "", 10)).toEqual(
    [older],
  );
  expect(nativeState.listArgs[0]).toEqual([
    connection.connectionId,
    connection.generation,
    scope.controlOrigin,
    scope.actorId,
    scope.installationId,
    "",
    10,
  ]);

  for (const response of [
    JSON.stringify([{ ...older, localConnectionId: "9".repeat(48) }]),
    JSON.stringify([lookup("batch-b"), lookup("batch-a")]),
    JSON.stringify(
      Array.from({ length: 11 }, (_, index) =>
        lookup(`batch-${String(index).padStart(2, "0")}`),
      ),
    ),
    "not-json",
  ]) {
    resetNative(response);
    await expect(
      listPendingPaidChatTerminals(connection, scope, "", 10),
    ).rejects.toBeDefined();
  }
  resetNative("[]");
  await expect(
    listPendingPaidChatTerminals(connection, scope, "", 11),
  ).rejects.toThrow("Terminal recovery scope unavailable");
  resetNative("x".repeat(40 * 1024 + 1));
  await expect(
    listPendingPaidChatTerminals(connection, scope, "", 10),
  ).rejects.toThrow("Terminal listing exceeds bound");
  await expect(
    listPendingPaidChatTerminals(
      { ...connection, network: "instagram" },
      scope,
      "",
      10,
    ),
  ).rejects.toThrow("Terminal recovery scope unavailable");
});

test("native terminal recording echoes exact accepted payload and installation", async () => {
  resetNative("[]");
  const proposed = lookup("batch-record");
  await recordPaidChatTerminal(connection, scope, proposed, accepted);
  expect(nativeState.recordArgs).toEqual([
    [
      connection.connectionId,
      connection.generation,
      scope.controlOrigin,
      scope.actorId,
      scope.installationId,
      JSON.stringify(proposed),
      JSON.stringify(accepted),
    ],
  ]);
  expect(JSON.stringify(nativeState.recordArgs)).not.toContain("session=");
});

test("recovery is bounded to one pending page and stops after actor cancellation", async () => {
  const repositoryPath = repository;
  const secureStorePath = `${repositoryPath}/messenger/node_modules/expo-secure-store/build/SecureStore.js`;
  const cryptoPath = `${repositoryPath}/messenger/node_modules/expo-crypto/build/Crypto.js`;
  const secureStore = {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
    async isAvailableAsync(): Promise<boolean> {
      return true;
    },
    async getItemAsync(): Promise<string> {
      return "123e4567-e89b-42d3-a456-426614174000";
    },
  };
  mock.module(secureStorePath, () => secureStore);
  mock.module(cryptoPath, () => ({
    randomUUID: () => "123e4567-e89b-42d3-a456-426614174000",
  }));

  const previousFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = Object.assign(
    async (input: r<RequestInfo | URL>): Promise<Response> => {
      fetchCalls++;
      return String(input).endsWith("/v1/me")
        ? Response.json({
            id: "actor-a",
            email: "actor@example.test",
            name: "Actor",
          })
        : Response.json({
            kind: "pending",
            batchId: "batch-a",
            bodySha256: "b".repeat(64),
          });
    },
    { preconnect: previousFetch.preconnect },
  );
  try {
    const { recoverPaidChatTerminals } =
      await import("../../messenger/src/data/ingest.js");
    resetNative(JSON.stringify([lookup("batch-a")]));
    const result = await recoverPaidChatTerminals(
      { getCookie: async () => "session=current" },
      scope.controlOrigin,
      scope.actorId,
      { accountId: "account-a", connection },
      new AbortController().signal,
      () => true,
    );
    expect(result).toEqual({ recorded: 0, pending: 1 });
    expect(nativeState.listArgs).toHaveLength(1);
    expect(nativeState.listArgs[0]?.[5]).toBe("");
    expect(nativeState.listArgs[0]?.[6]).toBe(10);
    expect(nativeState.listArgs[0]?.[4]).toBe(
      "123e4567-e89b-42d3-a456-426614174000",
    );

    const controller = new AbortController();
    const currentFetchCalls = fetchCalls;
    await expect(
      recoverPaidChatTerminals(
        {
          getCookie: async () => {
            controller.abort();
            return "session=former";
          },
        },
        scope.controlOrigin,
        scope.actorId,
        { accountId: "account-a", connection },
        controller.signal,
        () => true,
      ),
    ).rejects.toThrow("Control request cancelled");
    expect(fetchCalls).toBe(currentFetchCalls);
    expect(nativeState.listArgs).toHaveLength(1);
  } finally {
    globalThis.fetch = previousFetch;
  }
});
