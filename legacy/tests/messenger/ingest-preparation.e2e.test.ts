import { expect, test } from "bun:test";
import { withFixture, activeOwner, runWorker, callsFor } from "./ingest-preparation.support.js";
import type { Fixture, HttpObservation, WorkerReport } from "./ingest-preparation.support.js";


test("paid-chat preparation composes native lineage and snapshots mutable inputs", async () =>
  withFixture(async (app: re<Fixture>) => {
    const owner = await activeOwner(app);
    const initialDeviceRows = await app.db
      .selectFrom("ingest_devices")
      .selectAll()
      .execute();
    expect(initialDeviceRows).toEqual([]);

    const beforeSuccess = app.requests.length;
    const success = await runWorker(app, owner, "success");
    const successCalls = callsFor(app, beforeSuccess);
    expect(success.error).toBeNull();
    expect(success.events).toEqual([
      "native:link",
      "secure:available",
      "secure:get",
      "secure:set",
      "secure:get",
      "cookie",
      "http:me",
      "http:device",
      "http:source-link",
      "native:window",
    ]);
    expect(
      success.nativeCalls.map(
        (call: r<WorkerReport["nativeCalls"][number]>) => call.method,
      ),
    ).toEqual([
      "readWhatsAppPreparationLink",
      "listPendingPaidChatTerminals",
      "preparePaidChatWindow",
    ]);
    expect(
      successCalls.map(
        (call: r<HttpObservation>) => `${call.method} ${call.path}`,
      ),
    ).toEqual([
      "GET /v1/me",
      "POST /v1/ingest/devices",
      "POST /v1/ingest/source-links",
    ]);
    const deviceBody = successCalls[1]?.body as Record<string, unknown>;
    expect(Object.keys(deviceBody).sort()).toEqual(["installationId"]);
    const sourceBody = successCalls[2]?.body as Record<string, unknown>;
    expect(Object.keys(sourceBody).sort()).toEqual([
      "chat",
      "expectedAccessRevision",
      "expectedRuleRevision",
      "groupId",
      "linkEpoch",
      "localConnectionId",
      "registrationId",
    ]);
    expect(sourceBody.chat).toEqual(owner.chat);
    expect(success.nativeCalls[0]?.args).toEqual([
      "1".repeat(48),
      "2".repeat(48),
      owner.chat.accountId,
    ]);
    const nativeScope = success.nativeCalls[2]?.args[2] as Record<
      string,
      unknown
    >;
    expect(nativeScope).toMatchObject({
      actorId: owner.actorId,
      groupId: owner.groupId,
      portalId: owner.chat.conversationId,
      selectionMode: "explicit",
      connectionId: "1".repeat(48),
      accountId: owner.chat.accountId,
    });
    expect(success.nativeCalls[2]?.args[3]).toBe("0");
    expect(success.result).toMatchObject({
      kind: "prepared",
      cursorSequence: "3",
      window: { count: 3, selected: 2, deferred: 1 },
    });
    expect(
      await app.db.selectFrom("ingest_devices").selectAll().execute(),
    ).toHaveLength(1);
    expect(
      await app.db.selectFrom("device_source_links").selectAll().execute(),
    ).toHaveLength(1);
    expect(
      await app.db.selectFrom("owner_source_connections").selectAll().execute(),
    ).toHaveLength(1);

    const beforeMutation = app.requests.length;
    const mutatedInput = await runWorker(app, owner, "mutate-input");
    const mutationCalls = callsFor(app, beforeMutation);
    expect(mutatedInput.error).toBeNull();
    expect((mutationCalls[2]?.body as Record<string, unknown>).chat).toEqual(
      owner.chat,
    );
    expect(mutatedInput.nativeCalls[0]?.args).toEqual([
      "1".repeat(48),
      "2".repeat(48),
      owner.chat.accountId,
    ]);
    expect(
      (mutatedInput.nativeCalls[2]?.args[2] as Record<string, unknown>).groupId,
    ).toBe(owner.groupId);
  }));

test(
  "normal preparation rehydrates the single exact saved upload from a later bounded page",
  async () =>
    withFixture(async (app: re<Fixture>) => {
      const owner = await activeOwner(app);
      const start = app.requests.length;
      const resumed = await runWorker(app, owner, "resume-later-page");
      expect(resumed.error).toBeNull();
      expect(resumed.result).toMatchObject({
        kind: "replayed",
        scopeId: "9",
        window: {
          windowId: "17",
          afterSequence: "17",
          throughSequence: "18",
          identityDigest: "a".repeat(64),
        },
        continuation: {
          kind: "blocked",
          subsetAfter: "17",
          reason: "pending_receipt",
          unresolvedReceipts: true,
        },
      });
      const pages = resumed.nativeCalls.filter(
        (call: r<WorkerReport["nativeCalls"][number]>) =>
          call.method === "listPendingPaidChatTerminals",
      );
      expect(pages).toHaveLength(2);
      expect(pages[0]?.args[5]).toBe("");
      expect(pages[0]?.args[6]).toBe(10);
      expect(pages[1]?.args[5]).toBe((9).toString(16).padStart(64, "0"));
      expect(pages[1]?.args[6]).toBe(10);
      expect(
        resumed.nativeCalls.filter(
          (call: r<WorkerReport["nativeCalls"][number]>) =>
            call.method === "readSavedPaidChatUpload",
        ),
      ).toHaveLength(1);
      const prepared = resumed.nativeCalls.find(
        (call: r<WorkerReport["nativeCalls"][number]>) =>
          call.method === "preparePaidChatWindow",
      );
      expect(prepared?.args[3]).toBe("17");
      expect(
        callsFor(app, start).map((call: r<HttpObservation>) => call.path),
      ).toEqual(["/v1/me", "/v1/ingest/devices", "/v1/ingest/source-links"]);

      const noPending = await runWorker(app, owner, "resume-none");
      expect(noPending.error).toBeNull();
      expect(
        noPending.nativeCalls.map(
          (call: r<WorkerReport["nativeCalls"][number]>) => call.method,
        ),
      ).toEqual([
        "readWhatsAppPreparationLink",
        "listPendingPaidChatTerminals",
        "preparePaidChatWindow",
      ]);
      expect(noPending.nativeCalls[2]?.args[3]).toBe("0");

      const laterCursor = await runWorker(app, owner, "resume-nonzero");
      expect(laterCursor.error).toBeNull();
      expect(
        laterCursor.nativeCalls.map(
          (call: r<WorkerReport["nativeCalls"][number]>) => call.method,
        ),
      ).toEqual(["readWhatsAppPreparationLink", "preparePaidChatWindow"]);
      expect(laterCursor.nativeCalls[1]?.args[3]).toBe("17");

      const oldGeneration = await runWorker(
        app,
        owner,
        "resume-old-generation",
      );
      expect(oldGeneration.error).toBeNull();
      expect(oldGeneration.result).toMatchObject({ kind: "replayed" });
      expect(
        oldGeneration.nativeCalls.some(
          (call: r<WorkerReport["nativeCalls"][number]>) =>
            call.method === "readSavedPaidChatUpload",
        ),
      ).toBe(true);
    }),
  60_000,
);

test(
  "normal preparation refuses ambiguous, unbounded, foreign, and blocked saved uploads",
  async () =>
    withFixture(async (app: re<Fixture>) => {
      const owner = await activeOwner(app);
      for (const [
        scenario,
        expectedError,
        expectedPageCount,
        savedReadCount,
      ] of [
        ["resume-limit", "Saved preparation selection unavailable", 10, 0],
        ["resume-ambiguous", "Saved preparation selection unavailable", 1, 0],
        ["resume-foreign-scope", "Saved preparation scope changed", 1, 1],
        ["resume-saved-blocked", "Saved preparation source unavailable", 1, 1],
      ] as const) {
        const start = app.requests.length;
        const report = await runWorker(app, owner, scenario);
        expect(report.error).toBe(expectedError);
        const pages = report.nativeCalls.filter(
          (call: r<WorkerReport["nativeCalls"][number]>) =>
            call.method === "listPendingPaidChatTerminals",
        );
        expect(pages).toHaveLength(expectedPageCount);
        expect(
          pages.every(
            (call: r<WorkerReport["nativeCalls"][number]>) =>
              call.args[6] === 10,
          ),
        ).toBe(true);
        if (scenario === "resume-limit") {
          expect(pages[9]?.args[5]).toBe((89).toString(16).padStart(64, "0"));
          expect(pages[0]?.args[5]).toBe("");
        }
        expect(
          report.nativeCalls.filter(
            (call: r<WorkerReport["nativeCalls"][number]>) =>
              call.method === "readSavedPaidChatUpload",
          ),
        ).toHaveLength(savedReadCount);
        expect(
          report.nativeCalls.some(
            (call: r<WorkerReport["nativeCalls"][number]>) =>
              call.method === "preparePaidChatWindow",
          ),
        ).toBe(false);
        expect(
          callsFor(app, start).map((call: r<HttpObservation>) => call.path),
        ).toEqual(["/v1/me", "/v1/ingest/devices", "/v1/ingest/source-links"]);
      }
    }),
  60_000,
);

test(
  "normal preparation rejects saved scope, window, subset, and replay drift",
  async () =>
    withFixture(async (app: re<Fixture>) => {
      const owner = await activeOwner(app);
      const fields = [
        "controlOrigin",
        "actorId",
        "installationId",
        "registrationId",
        "sourceLinkId",
        "ownerConnectionId",
        "connectionId",
        "network",
        "accountId",
        "linkEpoch",
        "groupId",
        "portalId",
        "accessRevision",
        "ruleRevision",
        "selectionMode",
        "assignmentId",
        "assignmentEpoch",
        "version",
      ];
      const nativeFields = new Set([
        "controlOrigin",
        "actorId",
        "installationId",
        "registrationId",
        "sourceLinkId",
        "ownerConnectionId",
        "connectionId",
        "linkEpoch",
      ]);
      const schemaFields = new Set(["network", "version"]);
      const scenarios = [
        ...fields.map(
          (field) =>
            [
              `resume-scope-${field}`,
              schemaFields.has(field)
                ? "Native saved upload result invalid"
                : nativeFields.has(field)
                  ? "Native saved upload returned foreign evidence"
                  : "Saved preparation scope changed",
              false,
            ] as const,
        ),
        ["resume-window-id-drift", "Saved preparation window changed", true],
        [
          "resume-window-after-drift",
          "Native preparation window mismatch",
          true,
        ],
        [
          "resume-window-through-drift",
          "Saved preparation window changed",
          true,
        ],
        [
          "resume-window-digest-drift",
          "Saved preparation window changed",
          true,
        ],
        ["resume-subset-drift", "Saved preparation window changed", true],
        ["resume-continuation-drift", "Saved preparation window changed", true],
        [
          "resume-continuation-not-blocked",
          "Saved preparation window changed",
          true,
        ],
        [
          "resume-continuation-complete",
          "Saved preparation window changed",
          true,
        ],
        ["resume-result-prepared", "Saved preparation window changed", true],
      ] as const;
      for (const [scenario, expectedError, shouldPrepare] of scenarios) {
        const report = await runWorker(app, owner, scenario);
        expect(report.error).toBe(expectedError);
        const didPrepare = report.nativeCalls.some(
          (call: r<WorkerReport["nativeCalls"][number]>) =>
            call.method === "preparePaidChatWindow",
        );
        if (didPrepare !== shouldPrepare)
          throw new Error(
            `${scenario}: expected prepare=${shouldPrepare}, got ${didPrepare} (${report.error})`,
          );
        expect(
          report.nativeCalls.some(
            (call: r<WorkerReport["nativeCalls"][number]>) =>
              call.method === "readSavedPaidChatUpload",
          ),
        ).toBe(true);
        expect(report.result).toBeNull();
      }
    }),
  120_000,
);

test("paid-chat preparation restores native continuation across remount and validates its boundary", async () =>
  withFixture(async (app: re<Fixture>) => {
    const owner = await activeOwner(app);
    const firstMount = await runWorker(app, owner, "continuation-ready");
    const remount = await runWorker(app, owner, "continuation-ready");
    expect(firstMount.error).toBeNull();
    expect(remount.error).toBeNull();
    expect(firstMount.result).toMatchObject({
      kind: "prepared",
      cursorSequence: "3",
      window: { afterSequence: "0", throughSequence: "3" },
      continuation: {
        kind: "ready",
        subsetAfter: "1",
        unresolvedReceipts: true,
      },
    });
    expect(remount.result).toMatchObject({
      kind: "prepared",
      cursorSequence: "3",
      window: { afterSequence: "0", throughSequence: "3" },
      continuation: {
        kind: "ready",
        subsetAfter: "1",
        unresolvedReceipts: true,
      },
    });
    expect(remount.nativeCalls[2]?.args[3]).toBe("0");
    const firstContinuation = (firstMount.result as { continuation: unknown })
      .continuation;
    expect(remount.result).toMatchObject({
      window: { afterSequence: "0", throughSequence: "3" },
      continuation: firstContinuation,
    });

    for (const scenario of [
      "continuation-pending",
      "continuation-source-changed",
    ]) {
      const report = await runWorker(app, owner, scenario);
      expect(report.error).toBeNull();
      expect(report.result).toMatchObject({
        continuation: {
          kind: "blocked",
          subsetAfter: "0",
          reason:
            scenario === "continuation-pending"
              ? "pending_receipt"
              : "source_changed",
          unresolvedReceipts: true,
        },
      });
    }

    const complete = await runWorker(app, owner, "continuation-complete");
    expect(complete.error).toBeNull();
    expect(complete.result).toMatchObject({
      continuation: { kind: "complete", unresolvedReceipts: true },
    });
    expect(JSON.stringify(complete.result)).not.toContain("subsetAfter");

    for (const scenario of [
      "continuation-invalid-boundary",
      "continuation-invalid-blocked",
    ]) {
      const report = await runWorker(app, owner, scenario);
      expect(report.result).toBeNull();
      expect(report.error).not.toBeNull();
    }
  }));

test("saved upload races return their reason before declaration, body, or provider work", async () =>
  withFixture(async (app: re<Fixture>) => {
    const owner = await activeOwner(app);
    for (const [scenario, reason] of [
      ["upload-unresolved-pending", "pending_receipt"],
      ["upload-unresolved-source-changed", "source_changed"],
    ] as const) {
      const report = await runWorker(app, owner, scenario);
      expect(report.error).toBeNull();
      expect(report.result).toMatchObject({
        upload: { kind: "saved_upload_unresolved", reason },
      });
      const reportValue = report.result as {
        preparation: {
          generation: string;
          scope: {
            connectionId: string;
            controlOrigin: string;
            actorId: string;
            installationId: string;
          };
        };
        evidence: {
          sent: string[];
          fetchPaths: string[];
          nativeMethods: string[];
        };
      };
      expect(
        reportValue.evidence.sent.map(
          (encoded) => (JSON.parse(encoded) as { kind: string }).kind,
        ),
      ).toEqual(["lease"]);
      expect(reportValue.evidence.fetchPaths.sort()).toEqual([
        "/v1/ingest/context-tickets",
        "/v1/ingest/reservations",
        "/v1/ingest/tickets",
        "/v1/me",
      ]);
      expect(reportValue.evidence.nativeMethods).toContain(
        "readPaidChatUpload",
      );
      expect(reportValue.evidence.nativeMethods).not.toContain(
        "recordPaidChatUploadResult",
      );
      expect(reportValue.evidence.nativeMethods).not.toContain(
        "recordPaidChatTerminal",
      );
      expect(report.nativeCalls).not.toContainEqual(
        expect.objectContaining({ method: "recordPaidChatUploadResult" }),
      );
      expect(report.nativeCalls).not.toContainEqual(
        expect.objectContaining({ method: "recordPaidChatTerminal" }),
      );
      expect(reportValue.evidence.fetchPaths).not.toContain(
        "/v1/ingest/terminals/lookup",
      );
      if (scenario === "upload-unresolved-pending") {
        expect(reportValue.evidence.nativeMethods).toEqual([
          "readWhatsAppPreparationLink",
          "listPendingPaidChatTerminals",
          "preparePaidChatWindow",
          "readWhatsAppPreparationLink",
          "readPaidChatUpload",
          "listPendingPaidChatTerminals",
          "readSavedPaidChatUpload",
        ]);
        const pendingList = report.nativeCalls.find(
          (call: r<WorkerReport["nativeCalls"][number]>) =>
            call.method === "listPendingPaidChatTerminals",
        );
        expect(pendingList?.args).toEqual([
          reportValue.preparation.scope.connectionId,
          reportValue.preparation.generation,
          reportValue.preparation.scope.controlOrigin,
          reportValue.preparation.scope.actorId,
          reportValue.preparation.scope.installationId,
          "",
          10,
        ]);
        const savedRead = report.nativeCalls.find(
          (call: r<WorkerReport["nativeCalls"][number]>) =>
            call.method === "readSavedPaidChatUpload",
        );
        expect(savedRead?.args).toEqual([
          reportValue.preparation.scope.connectionId,
          reportValue.preparation.generation,
          reportValue.preparation.scope.controlOrigin,
          reportValue.preparation.scope.actorId,
          reportValue.preparation.scope.installationId,
          "a".repeat(64),
        ]);
      } else {
        expect(reportValue.evidence.nativeMethods).toEqual([
          "readWhatsAppPreparationLink",
          "listPendingPaidChatTerminals",
          "preparePaidChatWindow",
          "readWhatsAppPreparationLink",
          "readPaidChatUpload",
        ]);
      }
    }
  }));

test("an expired saved lease uses a fresh deadline through terminal ACK", async () =>
  withFixture(async (app: re<Fixture>) => {
    const owner = await activeOwner(app);
    const report = await runWorker(app, owner, "upload-lease-expired-reuse");
    expect(report.error).toBeNull();
    const result = report.result as {
      upload: unknown;
      uploadError: string | null;
      evidence: {
        sent: string[];
        nativeMethods: string[];
        initialDeadline: number;
        finalDeadline: number | null;
        leaseOperationId: string | null;
      };
    };
    expect(result.uploadError).toBeNull();
    expect(result.upload).toMatchObject({
      kind: "committed",
      batchId: "synthetic-batch-a",
    });
    expect(result.evidence.sent).toHaveLength(3);
    const declaration = JSON.parse(result.evidence.sent[1]!) as {
      kind: string;
      leaseId: string;
      leaseGeneration: number;
    };
    expect(declaration).toMatchObject({
      kind: "declare",
      leaseId: "fresh-lease-b",
      leaseGeneration: 2,
    });
    expect(result.evidence.sent[2]).toBe("<binary-body>");
    expect(result.evidence.finalDeadline).toBeGreaterThan(
      result.evidence.initialDeadline,
    );
    expect(result.evidence.leaseOperationId).not.toBe("seeded-lease-operation");
    expect(result.evidence.nativeMethods).toContain(
      "recordPaidChatUploadResult",
    );
    expect(result.evidence.nativeMethods).toContain("recordPaidChatTerminal");
  }));

test("a live lease operation replay never extends its original deadline", async () =>
  withFixture(async (app: re<Fixture>) => {
    const owner = await activeOwner(app);
    const report = await runWorker(app, owner, "upload-lease-live-replay");
    expect(report.error).toBeNull();
    const result = report.result as {
      upload: unknown;
      uploadError: string | null;
      evidence: {
        sent: string[];
        initialDeadline: number;
        finalDeadline: number | null;
        leaseOperationId: string | null;
      };
    };
    expect(result.uploadError).toBeNull();
    expect(result.upload).toMatchObject({ kind: "committed" });
    expect(result.evidence.sent[2]).toBe("<binary-body>");
    expect(result.evidence.finalDeadline).toBe(result.evidence.initialDeadline);
    const leaseRequest = JSON.parse(result.evidence.sent[0]!) as {
      operationId: string;
    };
    expect(leaseRequest.operationId).toBe("seeded-lease-operation");
    expect(result.evidence.leaseOperationId).toBe("seeded-lease-operation");
  }));

test("paid-chat preparation stops on failed identity, storage, native, and group checks", async () =>
  withFixture(async (app: re<Fixture>) => {
    const owner = await activeOwner(app);
    const failedScenarios = [
      "candidate-failure",
      "storage-failure",
      "actor-mismatch",
      "source-echo-mismatch",
      "native-scope-mismatch",
      "group-denied",
    ];
    for (const scenario of failedScenarios) {
      if (scenario === "group-denied") {
        await app.db
          .updateTable("paid_groups")
          .set({ status: "paused" })
          .where("id", "=", owner.groupId)
          .execute();
      }
      const from = app.requests.length;
      const report = await runWorker(app, owner, scenario);
      const calls = callsFor(app, from);
      if (scenario === "candidate-failure" || scenario === "storage-failure") {
        expect(calls).toEqual([]);
      } else if (scenario === "actor-mismatch") {
        expect(calls.map((call: r<HttpObservation>) => call.path)).toEqual([
          "/v1/me",
        ]);
      } else if (scenario === "group-denied") {
        expect(calls.map((call: r<HttpObservation>) => call.path)).toEqual([
          "/v1/me",
          "/v1/ingest/devices",
          "/v1/ingest/source-links",
        ]);
      } else {
        expect(calls.map((call: r<HttpObservation>) => call.path)).toEqual([
          "/v1/me",
          "/v1/ingest/devices",
          "/v1/ingest/source-links",
        ]);
      }
      expect(
        report.nativeCalls.some(
          (call: r<WorkerReport["nativeCalls"][number]>) =>
            call.method === "preparePaidChatWindow",
        ),
      ).toBe(scenario === "native-scope-mismatch");
    }
  }));

test("paid-chat preparation cancels when group or native identity changes", async () =>
  withFixture(async (app: re<Fixture>) => {
    const owner = await activeOwner(app);
    for (const scenario of ["switch-group", "switch-native"]) {
      const from = app.requests.length;
      const report = await runWorker(app, owner, scenario);
      expect(report.error).toBe("Preparation cancelled");
      expect(callsFor(app, from)).toEqual([]);
      expect(report.events).toEqual(["native:link"]);
    }
  }));
