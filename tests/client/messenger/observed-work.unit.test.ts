import "./expo-fetch-mock.js";

import { expect, mock, test } from "bun:test";
import { fileURLToPath } from "node:url";

import type {
  LocalConnection,
  LocalPaidPreparationResult,
  LocalPaidUploadResult,
  LocalPaidUploadTransport,
  LocalSavedPaidUploadResult,
} from "@common/contracts/connector";
import { ReadCommonSuggestion } from "@common/contracts/observed-work";
import type {
  AcceptedPaidChatTerminal,
  LookupIngestTerminal,
} from "@common/contracts/observed-work";
import type {
  ClaimAdmittedContinuation,
  ClaimAdmittedContinuationResult,
} from "@common/contracts/ingest";

const repository = fileURLToPath(new URL("../../../", import.meta.url));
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
type NativeSavedUploadArgs = [string, string, string, string, string, string];
const nativeState: {
  listArgs: NativeListArgs[];
  listRaw: string;
  recordArgs: NativeRecordArgs[];
  uploadArgs: NativeUploadArgs[];
  uploadRaw: string;
  savedUploadArgs: NativeSavedUploadArgs[];
  savedUploadRaw: string;
} = {
  listArgs: [],
  listRaw: "[]",
  recordArgs: [],
  uploadArgs: [],
  uploadRaw: "{}",
  savedUploadArgs: [],
  savedUploadRaw: "{}",
};

await mock.module(
  "../../../packages/client/messenger/modules/connector-runtime",
  () => ({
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
      async readSavedPaidChatUpload(
        connectionId: r<string>,
        generation: r<string>,
        controlOrigin: r<string>,
        actorId: r<string>,
        installationId: r<string>,
        batchId: r<string>,
      ): Promise<string> {
        nativeState.savedUploadArgs.push([
          connectionId,
          generation,
          controlOrigin,
          actorId,
          installationId,
          batchId,
        ]);
        return nativeState.savedUploadRaw;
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
  }),
);

const { listPendingPaidChatTerminals, recordPaidChatTerminal } =
  await import("../../../packages/client/messenger/src/connectors/runtime.js");
const { readPaidChatUpload } =
  await import("../../../packages/client/messenger/src/connectors/runtime.js");
const { lookupIngestTerminal, readCommonSuggestion } =
  await import("../../../packages/client/messenger/src/data/control.js");
const { claimAdmittedUploadContinuation } =
  await import("../../../packages/client/messenger/src/data/control.js");
const { readSavedPaidChatUpload } =
  await import("../../../packages/client/messenger/src/connectors/runtime.js");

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

function savedReady(
  expectedLookup: r<LookupIngestTerminal>,
): Extract<LocalSavedPaidUploadResult, { kind: "saved_ready" }> {
  const bodyJson = '{"saved":true}';
  const bodySha256 = "b".repeat(64);
  return {
    version: 1,
    kind: "saved_ready",
    connectionId: connection.connectionId,
    generation: connection.generation,
    scope: preparation.scope,
    scopeId: preparation.scopeId,
    windowId: preparation.window.windowId,
    windowAfter: preparation.window.afterSequence,
    windowThrough: preparation.window.throughSequence,
    windowIdentityDigest: preparation.window.identityDigest,
    subsetAfter: "0",
    subsetThrough: "2",
    originalGeneration: expectedLookup.connectionGeneration,
    originalTransport: {
      sessionId: "session-old",
      reservationId: "reservation-old",
      workerFence: 1,
      leaseId: "lease-old",
      leaseGeneration: 1,
    },
    encoderVersion: 1,
    batchId: expectedLookup.batchId,
    bodyJson,
    bodySha256,
    bodyBytes: new TextEncoder().encode(bodyJson).byteLength,
    observationCount: 1,
    lookup: expectedLookup,
    lookupDigest: "c".repeat(64),
    bindingDigest: "d".repeat(64),
    memberDigest: "e".repeat(64),
  };
}

const continuationClaimInput = {
  version: 1,
  operationId: "continuation-operation-a",
  batchId: "batch-continuation-a",
  windowId: "1",
  windowIdentityDigest: "a".repeat(64),
  bodySha256: "b".repeat(64),
  reservationId: "reservation-current",
} satisfies ClaimAdmittedContinuation;

const claimedContinuation: Extract<
  ClaimAdmittedContinuationResult,
  { kind: "claimed" }
> = {
  kind: "claimed",
  batchId: continuationClaimInput.batchId,
  scopeId: "1",
  windowId: continuationClaimInput.windowId,
  windowAfter: "0",
  windowThrough: "3",
  windowIdentityDigest: continuationClaimInput.windowIdentityDigest,
  subsetAfter: "0",
  subsetThrough: "3",
  encoderVersion: 1,
  bodySha256: continuationClaimInput.bodySha256,
  bodyBytes: 12,
  observationCount: 1,
  continuationId: "c".repeat(64),
  reservationId: continuationClaimInput.reservationId,
  workerFence: 8,
  reservationUntil: "2026-10-08T00:00:00.000Z",
  resource: {
    slotId: "slot-current",
    workerId: "worker-current",
    machineId: "machine-current",
    volumeId: "volume-current",
    resourceGeneration: 2,
  },
};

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
  nativeState.savedUploadArgs = [];
  nativeState.savedUploadRaw = raw;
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

test("saved upload reader binds the current runtime and accepts the exact original lookup", async () => {
  const originalLookup = lookup("1".repeat(64));
  const saved = savedReady(originalLookup);
  expect(saved.generation).toBe(connection.generation);
  expect(saved.originalGeneration).toBe(originalLookup.connectionGeneration);
  expect(saved.generation).not.toBe(saved.originalGeneration);
  resetNative(JSON.stringify(saved));

  expect(
    await readSavedPaidChatUpload(connection, scope, originalLookup),
  ).toEqual(saved);
  expect(nativeState.savedUploadArgs).toEqual([
    [
      connection.connectionId,
      connection.generation,
      scope.controlOrigin,
      scope.actorId,
      scope.installationId,
      originalLookup.batchId,
    ],
  ]);
  expect(nativeState.recordArgs).toEqual([]);

  const blocked: Extract<
    LocalSavedPaidUploadResult,
    { kind: "saved_blocked" }
  > = {
    version: 1,
    kind: "saved_blocked",
    connectionId: connection.connectionId,
    generation: connection.generation,
    batchId: originalLookup.batchId,
    reason: "source_changed",
  };
  resetNative(JSON.stringify(blocked));
  expect(
    await readSavedPaidChatUpload(connection, scope, originalLookup),
  ).toEqual(blocked);
});

test("saved upload reader refuses changed original evidence without terminal writes", async () => {
  const originalLookup = lookup("2".repeat(64));
  const saved = savedReady({
    ...originalLookup,
    bodySha256: "f".repeat(64),
  });
  resetNative(JSON.stringify(saved));
  await expect(
    readSavedPaidChatUpload(connection, scope, originalLookup),
  ).rejects.toThrow("Native saved upload returned foreign evidence");
  expect(nativeState.recordArgs).toEqual([]);

  resetNative(
    JSON.stringify({ ...saved, generation: saved.originalGeneration }),
  );
  await expect(
    readSavedPaidChatUpload(connection, scope, originalLookup),
  ).rejects.toThrow("Native saved upload returned a foreign batch");
  expect(nativeState.recordArgs).toEqual([]);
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
      init?: r<RequestInit>,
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

test("continuation claim enforces the request, response bound, identity, and status", async () => {
  const previousFetch = globalThis.fetch;
  const calls: {
    url: string;
    body: string;
    credentials: RequestCredentials | undefined;
    redirect: RequestRedirect | undefined;
  }[] = [];
  let status = 200;
  let responseBody: string = JSON.stringify(claimedContinuation);
  globalThis.fetch = Object.assign(
    async (
      input: r<RequestInfo | URL>,
      init?: r<RequestInit>,
    ): Promise<Response> => {
      calls.push({
        url: String(input),
        body: String(init?.body),
        credentials: init?.credentials,
        redirect: init?.redirect,
      });
      return new Response(responseBody, { status });
    },
    { preconnect: previousFetch.preconnect },
  );
  const client = { getCookie: async () => "session=current" };
  const signal = new AbortController().signal;
  try {
    expect(
      await claimAdmittedUploadContinuation(
        client,
        scope.controlOrigin,
        continuationClaimInput,
        signal,
        () => true,
      ),
    ).toEqual(claimedContinuation);
    expect(calls[0]).toEqual({
      url: `${scope.controlOrigin}/v1/ingest/continuations/claim`,
      body: JSON.stringify(continuationClaimInput),
      credentials: "omit",
      redirect: "error",
    });
    expect(
      new TextEncoder().encode(calls[0]!.body).byteLength,
    ).toBeLessThanOrEqual(4096);

    status = 409;
    responseBody = JSON.stringify({ kind: "pending_original" });
    expect(
      await claimAdmittedUploadContinuation(
        client,
        scope.controlOrigin,
        continuationClaimInput,
        signal,
        () => true,
      ),
    ).toEqual({ kind: "pending_original" });

    status = 200;
    const invalidInput = { ...continuationClaimInput, invalid: true };
    await expect(
      claimAdmittedUploadContinuation(
        client,
        scope.controlOrigin,
        invalidInput,
        signal,
        () => true,
      ),
    ).rejects.toThrow();
    expect(calls).toHaveLength(2);

    responseBody = JSON.stringify({
      ...claimedContinuation,
      bodySha256: "d".repeat(64),
    });
    await expect(
      claimAdmittedUploadContinuation(
        client,
        scope.controlOrigin,
        continuationClaimInput,
        signal,
        () => true,
      ),
    ).rejects.toThrow("Continuation claim identity changed");

    responseBody = JSON.stringify(claimedContinuation);
    status = 409;
    await expect(
      claimAdmittedUploadContinuation(
        client,
        scope.controlOrigin,
        continuationClaimInput,
        signal,
        () => true,
      ),
    ).rejects.toThrow("Continuation claim identity changed");

    status = 200;
    responseBody = `${JSON.stringify(claimedContinuation)}${" ".repeat(4097)}`;
    await expect(
      claimAdmittedUploadContinuation(
        client,
        scope.controlOrigin,
        continuationClaimInput,
        signal,
        () => true,
      ),
    ).rejects.toThrow("Control response exceeds bound");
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
  const secureStorePath = `${repositoryPath}/packages/client/messenger/node_modules/expo-secure-store/build/SecureStore.js`;
  const cryptoPath = `${repositoryPath}/packages/client/messenger/node_modules/expo-crypto/build/Crypto.js`;
  const secureStore = {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
    async isAvailableAsync(): Promise<boolean> {
      return true;
    },
    async getItemAsync(): Promise<string> {
      return "123e4567-e89b-42d3-a456-426614174000";
    },
  };
  await mock.module(secureStorePath, () => secureStore);
  await mock.module(cryptoPath, () => ({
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
      await import("../../../packages/client/messenger/src/data/ingest.js");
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
