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

const { lookupIngestTerminal, readCommonSuggestion } =
  await import("../../../packages/client/messenger/src/data/control.js");
const { claimAdmittedUploadContinuation } =
  await import("../../../packages/client/messenger/src/data/control.js");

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
