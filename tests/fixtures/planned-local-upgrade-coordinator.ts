import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { type } from "arktype";
import { IngestResource } from "@telephone/contracts/control";
import { OpaqueId, SafeNonnegativeRevision } from "@telephone/contracts/source";
import {
  CorrelatedReplyLedger,
  JsonLineFrameDecoder,
  writeJsonLineFrame,
} from "./planned-local-upgrade-transport.js";
import {
  createPlannedLocalSlotUpgradeCoordinator,
} from "./planned-local-slot-upgrade.js";
import type {
  PlannedLocalUpgradeHandoff,
  PlannedLocalSlotUpgradeOwner,
} from "./planned-local-slot-upgrade.js";
import {
  openControlDatabase,
  type ControlSchema,
} from "../../packages/storage/src/control.js";
import {
  openTenantDatabase,
  type TenantSchema,
} from "../../packages/storage/src/tenant.js";
import type {
  PlannedLocalWorkerCreatedCandidate,
  PlannedLocalWorkerVerifiedCandidate,
} from "./ingest-local-lifecycle.js";
import type { Kysely } from "kysely";

const Digest = type("string").matching(/^[0-9a-f]{64}$/u);
const ProcessId = type("string").matching(/^[0-9a-f]{32}$/u);
const Text = type("string > 0").atMostLength(4096);
const DatabaseUrl = type("string > 0")
  .atMostLength(2048)
  .matching(/^file:(?:\/\/(?:localhost)?\/|\/)[^?#]+$/u);
const Handoff = type({
  "+": "reject",
  version: "1",
  runId: OpaqueId,
  parentSessionId: OpaqueId,
  parentExitCode: "0",
  ownerCloseCompleted: "true",
  ownerRootPath: Text,
  journalPath: Text,
  modeMarkerPath: Text,
  ownerRootAbsent: "true",
  actorId: OpaqueId,
  groupId: OpaqueId,
  tenantId: OpaqueId,
  ownerDatabaseName: Text,
  oldResourcePayload: Text,
  oldWorkerOrigin: Text,
  controlOrigin: Text,
  oldWssPath: Text,
  oldLifecycleAuthorityId: Text,
  oldCredentialDigest: Digest,
  oldCleanReceiptId: Text,
  oldVerifiedAt: Text,
  oldOwnerRegistryDigest: Digest,
  newOwnerRegistryDigest: Digest,
  unresolvedBatchId: OpaqueId,
  unresolvedBatchBodySha256: Digest,
  unresolvedBatchEvidenceSha256: Digest,
  unresolvedBatchTerminalAbsent: "true",
  historicalControlAcceptanceIds: OpaqueId.array(),
  historicalControlAcceptanceBindingsSha256: Digest,
  tlsCaDerSha256: Digest,
  controlTlsLeafDerSha256: Digest,
  workerTlsLeafDerSha256: Digest,
  journalDevice: SafeNonnegativeRevision,
  journalInode: SafeNonnegativeRevision,
  journalByteLength: SafeNonnegativeRevision,
  journalPrefixSha256: Digest,
  modeMarkerSha256: Digest,
  knownCalls: SafeNonnegativeRevision,
  unknownCalls: "0",
  inFlightCalls: "0",
  remainingCalls: SafeNonnegativeRevision,
  providerCallCap: SafeNonnegativeRevision,
  handoffSha256: Digest,
  claimSha256: Digest,
});
const CreatedCandidate = type({
  "+": "reject",
  resource: IngestResource,
  resourcePayload: Text,
  workerOrigin: Text,
  wssPath: Text,
  controlOrigin: Text,
  tlsCaDerSha256: Digest,
  controlTlsLeafDerSha256: Digest,
  workerTlsLeafDerSha256: Digest,
  credentialDigest: Digest,
  lifecycleAuthorityId: Text,
  creationReceiptId: Text,
});
const VerifiedCandidate = type({
  "+": "reject",
  resource: IngestResource,
  resourcePayload: Text,
  workerOrigin: Text,
  wssPath: Text,
  controlOrigin: Text,
  tlsCaDerSha256: Digest,
  controlTlsLeafDerSha256: Digest,
  workerTlsLeafDerSha256: Digest,
  credentialDigest: Digest,
  lifecycleAuthorityId: Text,
  creationReceiptId: Text,
  cleanReceiptId: Text,
  verificationDigest: Digest,
  verifiedAt: Text,
});

type PhaseName = "begin" | "create_candidate" | "verify_candidate" | "publish";
type OwnerOperation = "start_successor" | "verify_successor";
interface InitializeCommand {
  kind: "initialize";
  requestId: string;
  sessionId: string;
  controlDatabaseUrl: string;
  tenantDatabaseUrl: string;
  handoff: PlannedLocalUpgradeHandoff;
}
interface PhaseCommand {
  kind: "phase";
  requestId: string;
  sessionId: string;
  phase: PhaseName;
}
type OwnerReplyValue =
  | {
      kind: "owner_reply";
      requestId: string;
      sessionId: string;
      operation: "start_successor";
      ok: true;
      result: PlannedLocalWorkerCreatedCandidate;
    }
  | {
      kind: "owner_reply";
      requestId: string;
      sessionId: string;
      operation: "verify_successor";
      ok: true;
      result: PlannedLocalWorkerVerifiedCandidate;
    }
  | {
      kind: "owner_reply";
      requestId: string;
      sessionId: string;
      operation: OwnerOperation;
      ok: false;
      error: string;
    };
type OwnerRequestValue =
  | {
      kind: "owner_request";
      requestId: string;
      sessionId: string;
      operation: "start_successor";
      resource: IngestResource;
    }
  | {
      kind: "owner_request";
      requestId: string;
      sessionId: string;
      operation: "verify_successor";
      resource: IngestResource;
      candidate: PlannedLocalWorkerCreatedCandidate;
    };
type PhaseReplyValue =
  | {
      kind: "phase_reply";
      requestId: string;
      sessionId: string;
      phase: "begin";
      ok: true;
      upgradeId: string;
      committedPhase: "slot_quarantined";
    }
  | {
      kind: "phase_reply";
      requestId: string;
      sessionId: string;
      phase: "create_candidate";
      ok: true;
      candidate: PlannedLocalWorkerCreatedCandidate;
      committedPhase: "candidate_created";
    }
  | {
      kind: "phase_reply";
      requestId: string;
      sessionId: string;
      phase: "verify_candidate";
      ok: true;
      candidate: PlannedLocalWorkerVerifiedCandidate;
      committedPhase: "candidate_verified";
    }
  | {
      kind: "phase_reply";
      requestId: string;
      sessionId: string;
      phase: "publish";
      ok: true;
      committedPhase: "published";
    }
  | {
      kind: "phase_reply";
      requestId: string;
      sessionId: string;
      phase: PhaseName;
      ok: false;
      error: string;
    };
const Initialize = type({
  "+": "reject",
  kind: "'initialize'",
  requestId: ProcessId,
  sessionId: ProcessId,
  controlDatabaseUrl: DatabaseUrl,
  tenantDatabaseUrl: DatabaseUrl,
  handoff: Handoff,
});
const Phase = type({
  "+": "reject",
  kind: "'phase'",
  requestId: ProcessId,
  sessionId: ProcessId,
  phase: "'begin' | 'create_candidate' | 'verify_candidate' | 'publish'",
});
const OwnerReply = type({
  "+": "reject",
  kind: "'owner_reply'",
  requestId: ProcessId,
  sessionId: ProcessId,
  operation: "'start_successor'",
  ok: "true",
  result: CreatedCandidate,
}).or(
  type({
    "+": "reject",
    kind: "'owner_reply'",
    requestId: ProcessId,
    sessionId: ProcessId,
    operation: "'verify_successor'",
    ok: "true",
    result: VerifiedCandidate,
  }),
).or(
  type({
    "+": "reject",
    kind: "'owner_reply'",
    requestId: ProcessId,
    sessionId: ProcessId,
    operation: "'start_successor' | 'verify_successor'",
    ok: "false",
    error: Text,
  }),
);
const OwnerRequest = type({
  "+": "reject",
  kind: "'owner_request'",
  requestId: ProcessId,
  sessionId: ProcessId,
  operation: "'start_successor'",
  resource: IngestResource,
}).or(
  type({
    "+": "reject",
    kind: "'owner_request'",
    requestId: ProcessId,
    sessionId: ProcessId,
    operation: "'verify_successor'",
    resource: IngestResource,
    candidate: CreatedCandidate,
  }),
);
interface ReadyValue {
  kind: "ready";
  sessionId: string;
}
const Ready = type({
  "+": "reject",
  kind: "'ready'",
  sessionId: ProcessId,
});
const Initialized = type({
  "+": "reject",
  kind: "'initialized'",
  requestId: ProcessId,
  sessionId: ProcessId,
  ok: "true",
});
const PhaseReply = type({
  "+": "reject",
  kind: "'phase_reply'",
  requestId: ProcessId,
  sessionId: ProcessId,
  phase: "'begin'",
  ok: "true",
  upgradeId: OpaqueId,
  committedPhase: "'slot_quarantined'",
}).or(
  type({
    "+": "reject",
    kind: "'phase_reply'",
    requestId: ProcessId,
    sessionId: ProcessId,
    phase: "'create_candidate'",
    ok: "true",
    candidate: CreatedCandidate,
    committedPhase: "'candidate_created'",
  }),
).or(
  type({
    "+": "reject",
    kind: "'phase_reply'",
    requestId: ProcessId,
    sessionId: ProcessId,
    phase: "'verify_candidate'",
    ok: "true",
    candidate: VerifiedCandidate,
    committedPhase: "'candidate_verified'",
  }),
).or(
  type({
    "+": "reject",
    kind: "'phase_reply'",
    requestId: ProcessId,
    sessionId: ProcessId,
    phase: "'publish'",
    ok: "true",
    committedPhase: "'published'",
  }),
).or(
  type({
    "+": "reject",
    kind: "'phase_reply'",
    requestId: ProcessId,
    sessionId: ProcessId,
    phase: "'begin' | 'create_candidate' | 'verify_candidate' | 'publish'",
    ok: "false",
    error: Text,
  }),
);

type ProcessFrame =
  | InitializeCommand
  | PhaseCommand
  | OwnerRequestValue
  | OwnerReplyValue
  | PhaseReplyValue
  | ReadyValue
  | InitializedReplyValue;
const ProcessFrame = Initialize.or(Phase).or(OwnerRequest).or(OwnerReply)
  .or(Ready)
  .or(Initialized)
  .or(PhaseReply);
type SessionReply = PhaseReplyValue & { requestId: string };
interface InitializedReplyValue {
  kind: "initialized";
  requestId: string;
  sessionId: string;
  ok: true;
}
type LifecycleOwner = PlannedLocalSlotUpgradeOwner;

const MAX_PHASE_WAIT_MS = 30_000;
const MAX_OWNER_WAIT_MS = 30_000;
const MAX_START_WAIT_MS = 10_000;
const MAX_KILL_WAIT_MS = 5_000;
const MAX_WRITE_WAIT_MS = 5_000;

function requestId(): string {
  return randomUUID().replaceAll("-", "");
}

function bounded<T>(pending: r<Promise<T>>, waitMs: r<number>, stage: r<string>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    pending,
    new Promise<never>((
      _resolve: r<(value: never) => void>,
      reject: r<(reason: re<Error>) => void>,
    ) => {
      timer = setTimeout(() => reject(new Error(`Coordinator ${stage} timed out`)), waitMs);
    }),
  ]).finally(() => clearTimeout(timer!));
}

function processInputWriter(
  child: r<Bun.Subprocess<"pipe", "pipe", "inherit">>,
): WritableStreamDefaultWriter<Uint8Array> {
  return new WritableStream<Uint8Array>({
    async write(bytes: r<Uint8Array>) {
      child.stdin.write(bytes);
      await child.stdin.flush();
    },
    abort() {
      child.stdin.end();
    },
    close() {
      child.stdin.end();
    },
  }).getWriter();
}

export interface PlannedLocalUpgradeCoordinatorProcessOptions {
  controlDatabaseUrl: string;
  tenantDatabaseUrl: string;
  handoff: PlannedLocalUpgradeHandoff;
  owner: LifecycleOwner;
}

export interface PlannedLocalUpgradeCoordinatorProcess {
  begin(): Promise<{ upgradeId: string; phase: "slot_quarantined" }>;
  createAndRecordCandidate(): Promise<{
    candidate: PlannedLocalWorkerCreatedCandidate;
    phase: "candidate_created";
  }>;
  verifyCandidate(): Promise<{
    candidate: PlannedLocalWorkerVerifiedCandidate;
    phase: "candidate_verified";
  }>;
  publish(): Promise<{ phase: "published" }>;
  killAndWait(): Promise<number>;
}

export async function startPlannedLocalUpgradeCoordinatorProcess(
  options: r<PlannedLocalUpgradeCoordinatorProcessOptions>,
): Promise<PlannedLocalUpgradeCoordinatorProcess> {
  const handoff = Handoff.assert(options.handoff);
  const controlDatabaseUrl = DatabaseUrl.assert(options.controlDatabaseUrl);
  const tenantDatabaseUrl = DatabaseUrl.assert(options.tenantDatabaseUrl);
  const sessionId = requestId();
  const child = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      fileURLToPath(new URL("./planned-local-upgrade-coordinator.ts", import.meta.url)),
      "--planned-local-upgrade-coordinator",
      sessionId,
    ],
    { stdin: "pipe", stdout: "pipe", stderr: "inherit", env: {} },
  );
  const output = child.stdout.getReader();
  const inputWriter = processInputWriter(child);
  const decoder = new JsonLineFrameDecoder();
  const phaseLedger = new CorrelatedReplyLedger<SessionReply>();
  let initLedger: CorrelatedReplyLedger<InitializedReplyValue> | null = null;
  let readyResolve: ((value: void) => void) | null = null;
  let readyReject: r<(reason: re<Error>) => void> | null = null;
  const ready = new Promise<void>((
    resolve: r<() => void>,
    reject: r<(reason?: re<unknown>) => void>,
  ) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  let phaseInFlight: PhaseCommand["phase"] | null = null;
  let ownerRequestInFlight: string | null = null;
  let ownerRequestSeen = false;
  const seenChildRequestIds = new Set<string>();
  seenChildRequestIds.add(sessionId);
  let phaseFailed = false;
  let stopped = false;
  let expectedPhase: PhaseCommand["phase"] | "complete" = "begin";
  const send = (frame: unknown) =>
    bounded(
      writeJsonLineFrame(inputWriter, ProcessFrame.assert(frame)),
      MAX_WRITE_WAIT_MS,
      "pipe write",
    );

  const handleOwnerRequest = async (input: unknown): Promise<void> => {
    const command = OwnerRequest.assert(input);
    if (
      command.sessionId !== sessionId ||
      seenChildRequestIds.has(command.requestId) ||
      ownerRequestInFlight !== null ||
      ownerRequestSeen ||
      phaseInFlight !==
        (command.operation === "start_successor"
          ? "create_candidate"
          : "verify_candidate")
    )
      throw new Error("Coordinator owner request is out of phase");
    seenChildRequestIds.add(command.requestId);
    ownerRequestInFlight = command.requestId;
    ownerRequestSeen = true;
    try {
      const result =
        command.operation === "start_successor"
          ? await bounded(
              options.owner.startUnreservedSuccessor(command.resource),
              MAX_OWNER_WAIT_MS,
              "owner start",
            )
          : await bounded(
              options.owner.verifyUnreservedSuccessor(
                command.resource,
                command.candidate,
              ),
              MAX_OWNER_WAIT_MS,
              "owner verify",
            );
      const validated =
        command.operation === "start_successor"
          ? CreatedCandidate.assert(result)
          : VerifiedCandidate.assert(result);
      await send({
        kind: "owner_reply",
        requestId: command.requestId,
        sessionId,
        operation: command.operation,
        ok: true,
        result: validated,
      });
    } catch {
      await send({
        kind: "owner_reply",
        requestId: command.requestId,
        sessionId,
        operation: command.operation,
        ok: false,
        error: "Coordinator owner operation failed",
      });
    } finally {
      ownerRequestInFlight = null;
    }
  };

  const dispatchFrame = (frameText: string): void => {
    let input: unknown;
    try {
      input = JSON.parse(frameText);
    } catch {
      throw new Error("Coordinator frame is not valid JSON");
    }
    if (Ready.allows(input)) {
      const frame = Ready.assert(input);
      if (frame.sessionId !== sessionId || readyResolve === null)
        throw new Error("Coordinator ready identity mismatch");
      readyResolve();
      readyResolve = null;
      return;
    }
    if (Initialized.allows(input)) {
      const frame = Initialized.assert(input);
      if (frame.sessionId !== sessionId || initLedger === null)
        throw new Error("Coordinator initialized identity mismatch");
      initLedger.accept(frame);
      return;
    }
    if (OwnerRequest.allows(input)) {
      void handleOwnerRequest(input).catch((error: unknown) => {
        phaseLedger.fail(
          error instanceof Error ? error : new Error("Coordinator owner request failed"),
        );
      });
      return;
    }
    const reply = PhaseReply.assert(input);
    if (reply.sessionId !== sessionId)
      throw new Error("Coordinator reply session mismatch");
    phaseLedger.accept(reply);
  };

  const readOutput = async (): Promise<void> => {
    try {
      while (true) {
        const { done, value } = await output.read();
        if (done) {
          decoder.finish();
          if (!stopped)
            throw new Error(`Coordinator exited before completion (${await child.exited})`);
          return;
        }
        decoder.push(value, (frame: r<string>) => dispatchFrame(frame));
      }
    } catch (error: unknown) {
      const failure = error instanceof Error ? error : new Error("Coordinator output failed");
      readyReject?.(failure);
      readyReject = null;
      initLedger?.fail(failure);
      phaseLedger.fail(failure);
    } finally {
      output.releaseLock();
    }
  };
  const outputDone = readOutput();
  let killPromise: Promise<number> | null = null;
  const killCapturedCoordinator = (): Promise<number> => {
    if (killPromise !== null) return killPromise;
    if (child.exitCode !== null || child.signalCode !== null)
      return Promise.reject(new Error("Coordinator exited before captured SIGKILL"));
    stopped = true;
    killPromise = (async () => {
      try {
        child.kill("SIGKILL");
        const exitCode = await bounded(child.exited, MAX_KILL_WAIT_MS, "SIGKILL exit");
        if (child.signalCode !== "SIGKILL")
          throw new Error("Coordinator did not exit from captured SIGKILL");
        return exitCode;
      } finally {
        phaseLedger.fail(new Error("Coordinator process was killed"));
        initLedger?.fail(new Error("Coordinator process was killed"));
        await bounded(inputWriter.abort(), MAX_KILL_WAIT_MS, "pipe abort").catch(
          () => undefined,
        );
        await bounded(outputDone, MAX_KILL_WAIT_MS, "coordinator output drain").catch(
          () => undefined,
        );
      }
    })();
    return killPromise;
  };

  try {
    await bounded(ready, MAX_START_WAIT_MS, "startup");
    const initRequestId = requestId();
    seenChildRequestIds.add(initRequestId);
    const currentInitLedger = new CorrelatedReplyLedger<InitializedReplyValue>();
    initLedger = currentInitLedger;
    const initReply = currentInitLedger.register(initRequestId, "initialized");
    const initialization = Promise.all([
      send({
        kind: "initialize",
        requestId: initRequestId,
        sessionId,
        controlDatabaseUrl,
        tenantDatabaseUrl,
        handoff,
      }),
      initReply,
    ]).then((result: r<[void, InitializedReplyValue]>) => result[1]);
    // Initialization completes only after both normal database openers return.
    await bounded(initialization, MAX_START_WAIT_MS, "initialization");
  } catch (error: unknown) {
    try {
      child.kill("SIGKILL");
    } catch {
      // The captured exit promise remains authoritative.
    }
    try {
      if (child.exitCode === null && child.signalCode === null)
        child.kill("SIGKILL");
    } catch {
      // The captured process exit below remains authoritative.
    }
    await bounded(child.exited, MAX_KILL_WAIT_MS, "startup child exit").catch(() => undefined);
    await bounded(inputWriter.abort(), MAX_KILL_WAIT_MS, "startup pipe abort").catch(
      () => undefined,
    );
    await bounded(outputDone, MAX_KILL_WAIT_MS, "startup output drain").catch(() => undefined);
    throw error;
  }

  const phase = async (name: PhaseCommand["phase"]): Promise<PhaseReplyValue> => {
    if (
      stopped ||
      phaseFailed ||
      killPromise !== null ||
      name !== expectedPhase ||
      phaseInFlight !== null
    )
      throw new Error("Coordinator phase is not available");
    const id = requestId();
    if (seenChildRequestIds.has(id))
      throw new Error("Coordinator request ID was reused");
    seenChildRequestIds.add(id);
    phaseInFlight = name;
    ownerRequestSeen = false;
    const pending = phaseLedger.register(id, "phase_reply");
    try {
      const reply = PhaseReply.assert(
        await bounded(
          Promise.all([
            send({ kind: "phase", requestId: id, sessionId, phase: name }),
            pending,
          ]).then((result: r<[void, SessionReply]>) => result[1]),
          MAX_PHASE_WAIT_MS,
          `${name} phase`,
        ),
      );
      if (reply.ok !== true || reply.phase !== name)
        throw new Error(reply.ok === false ? reply.error : "Coordinator phase reply mismatch");
      expectedPhase =
        name === "begin"
          ? "create_candidate"
          : name === "create_candidate"
            ? "verify_candidate"
            : name === "verify_candidate"
              ? "publish"
              : "complete";
      return reply;
    } catch (error: unknown) {
      phaseFailed = true;
      if (child.exitCode === null && child.signalCode === null)
        await killCapturedCoordinator().catch(() => undefined);
      throw error;
    } finally {
      phaseInFlight = null;
    }
  };
  let upgradeId: string | null = null;
  return {
    async begin() {
      const reply = await phase("begin");
      if (reply.phase !== "begin" || reply.ok !== true)
        throw new Error("Coordinator begin reply is invalid");
      upgradeId = reply.upgradeId;
      return { upgradeId, phase: reply.committedPhase };
    },
    async createAndRecordCandidate() {
      if (upgradeId === null) throw new Error("Coordinator has not begun");
      const reply = await phase("create_candidate");
      if (reply.phase !== "create_candidate" || reply.ok !== true)
        throw new Error("Coordinator candidate reply is invalid");
      return {
        candidate: CreatedCandidate.assert(reply.candidate),
        phase: reply.committedPhase,
      };
    },
    async verifyCandidate() {
      if (upgradeId === null) throw new Error("Coordinator has not begun");
      const reply = await phase("verify_candidate");
      if (reply.phase !== "verify_candidate" || reply.ok !== true)
        throw new Error("Coordinator verification reply is invalid");
      return {
        candidate: VerifiedCandidate.assert(reply.candidate),
        phase: reply.committedPhase,
      };
    },
    async publish() {
      if (upgradeId === null) throw new Error("Coordinator has not begun");
      const reply = await phase("publish");
      if (reply.phase !== "publish" || reply.ok !== true)
        throw new Error("Coordinator publish reply is invalid");
      return { phase: reply.committedPhase };
    },
    async killAndWait() {
      return await killCapturedCoordinator();
    },
  };
}

interface PendingOwnerCall {
  requestId: string;
  operation: OwnerRequestValue["operation"];
  timer: ReturnType<typeof setTimeout>;
}

async function runCoordinator(sessionId: string): Promise<void> {
  const decoder = new JsonLineFrameDecoder();
  const pendingOwners = new CorrelatedReplyLedger<OwnerReplyValue>();
  let pendingOwnerCall: PendingOwnerCall | null = null;
  const databases: {
    control: Kysely<ControlSchema> | null;
    tenant: Kysely<TenantSchema> | null;
  } = { control: null, tenant: null };
  let coordinator: ReturnType<typeof createPlannedLocalSlotUpgradeCoordinator> | null = null;
  let activeHandoff: PlannedLocalUpgradeHandoff | null = null;
  let upgradeId: string | null = null;
  let expectedPhase: PhaseCommand["phase"] | "complete" = "begin";
  let phaseInFlight = false;
  let initializeInFlight = false;
  const seenCommandRequestIds = new Set<string>();
  const seenOwnerRequestIds = new Set<string>();
  seenOwnerRequestIds.add(sessionId);
  let commandTail = Promise.resolve();
  const stdoutWriter = new WritableStream<Uint8Array>({
    write(bytes: r<Uint8Array>) {
      return new Promise<void>((
        resolve: r<() => void>,
        reject: r<(reason?: re<unknown>) => void>,
      ) => {
        process.stdout.write(bytes, (error: re<Error | null | undefined>) => {
          if (error !== undefined && error !== null) reject(error);
          else resolve();
        });
      });
    },
  }).getWriter();
  const send = async (frame: unknown): Promise<void> =>
    bounded(
      writeJsonLineFrame(stdoutWriter, ProcessFrame.assert(frame)),
      MAX_WRITE_WAIT_MS,
      "stdout write",
    );
  const ownerCall = async (
    operation: OwnerOperation,
    resource: r<IngestResource>,
    candidate?: r<PlannedLocalWorkerCreatedCandidate>,
  ): Promise<PlannedLocalWorkerCreatedCandidate | PlannedLocalWorkerVerifiedCandidate> => {
    if (pendingOwnerCall !== null)
      throw new Error("Coordinator owner request is already pending");
    const id = requestId();
    if (seenOwnerRequestIds.has(id))
      throw new Error("Coordinator owner request ID was reused");
    seenOwnerRequestIds.add(id);
    const response = pendingOwners.register(id, "owner_reply");
    const timer = setTimeout(() => {
      pendingOwners.fail(new Error("Coordinator owner reply timed out"));
    }, MAX_OWNER_WAIT_MS);
    pendingOwnerCall = { requestId: id, operation, timer };
    const request =
      operation === "start_successor"
        ? { kind: "owner_request", requestId: id, sessionId, operation, resource }
        : {
            kind: "owner_request",
            requestId: id,
            sessionId,
            operation,
            resource,
            candidate: CreatedCandidate.assert(candidate),
          };
    try {
      const ledgerReply = await bounded(
        Promise.all([send(request), response]).then(
          (result: r<[void, OwnerReplyValue]>) => result[1],
        ),
        MAX_OWNER_WAIT_MS,
        "owner reply",
      );
      if (!ledgerReply.ok) throw new Error(ledgerReply.error);
      return operation === "start_successor"
        ? CreatedCandidate.assert(ledgerReply.result)
        : VerifiedCandidate.assert(ledgerReply.result);
    } catch (error: unknown) {
      pendingOwners.fail(
        error instanceof Error ? error : new Error("Coordinator owner RPC failed"),
      );
      throw error;
    } finally {
      clearTimeout(timer);
      pendingOwnerCall = null;
    }
  };
  const owner: PlannedLocalSlotUpgradeOwner = {
    async startUnreservedSuccessor(resource: r<IngestResource>) {
      return CreatedCandidate.assert(
        await ownerCall("start_successor", resource),
      );
    },
    async verifyUnreservedSuccessor(
      resource: r<IngestResource>,
      candidate: r<PlannedLocalWorkerCreatedCandidate>,
    ) {
      return VerifiedCandidate.assert(
        await ownerCall("verify_successor", resource, candidate),
      );
    },
  };
  const dispatch = async (input: unknown): Promise<void> => {
    if (OwnerReply.allows(input)) {
      const reply = OwnerReply.assert(input);
      if (
        reply.sessionId !== sessionId ||
        pendingOwnerCall === null ||
        reply.requestId !== pendingOwnerCall.requestId ||
        reply.operation !== pendingOwnerCall.operation
      )
        throw new Error("Coordinator owner reply correlation mismatch");
      clearTimeout(pendingOwnerCall.timer);
      pendingOwners.accept(reply);
      return;
    }
    if (Initialize.allows(input)) {
      const command = Initialize.assert(input);
      if (
        command.sessionId !== sessionId ||
        coordinator !== null ||
        command.requestId.length === 0
      )
        throw new Error("Coordinator initialization identity mismatch");
      activeHandoff = Handoff.assert(command.handoff);
      databases.control = await openControlDatabase(command.controlDatabaseUrl);
      databases.tenant = await openTenantDatabase(command.tenantDatabaseUrl);
      coordinator = createPlannedLocalSlotUpgradeCoordinator(
        databases.control,
        databases.tenant,
        owner,
      );
      await send({
        kind: "initialized",
        requestId: command.requestId,
        sessionId,
        ok: true,
      });
      return;
    }
    const command = Phase.assert(input);
    if (
      command.sessionId !== sessionId ||
      coordinator === null ||
      activeHandoff === null ||
      !phaseInFlight ||
      command.phase !== expectedPhase
    )
      throw new Error("Coordinator phase command is out of order");
    try {
      switch (command.phase) {
        case "begin": {
          const result = await coordinator.begin(activeHandoff);
          upgradeId = result.upgradeId;
          expectedPhase = "create_candidate";
          await send({
            kind: "phase_reply",
            requestId: command.requestId,
            sessionId,
            phase: command.phase,
            ok: true,
            upgradeId,
            committedPhase: "slot_quarantined",
          });
          break;
        }
        case "create_candidate": {
          if (upgradeId === null) throw new Error("Coordinator has not begun");
          const result = await coordinator.createAndRecordCandidate(upgradeId);
          expectedPhase = "verify_candidate";
          await send({
            kind: "phase_reply",
            requestId: command.requestId,
            sessionId,
            phase: command.phase,
            ok: true,
            candidate: CreatedCandidate.assert(result),
            committedPhase: "candidate_created",
          });
          break;
        }
        case "verify_candidate": {
          if (upgradeId === null) throw new Error("Coordinator has not begun");
          const result = await coordinator.verifyCandidate(upgradeId);
          expectedPhase = "publish";
          await send({
            kind: "phase_reply",
            requestId: command.requestId,
            sessionId,
            phase: command.phase,
            ok: true,
            candidate: VerifiedCandidate.assert(result),
            committedPhase: "candidate_verified",
          });
          break;
        }
        case "publish": {
          if (upgradeId === null) throw new Error("Coordinator has not begun");
          await coordinator.publish(upgradeId);
          expectedPhase = "complete";
          await send({
            kind: "phase_reply",
            requestId: command.requestId,
            sessionId,
            phase: command.phase,
            ok: true,
            committedPhase: "published",
          });
          break;
        }
      }
    } catch {
      await send({
        kind: "phase_reply",
        requestId: command.requestId,
        sessionId,
        phase: command.phase,
        ok: false,
        error: "Coordinator phase failed",
      });
    }
  };
  try {
    await send({ kind: "ready", sessionId });
    for await (const chunk of process.stdin) {
      decoder.push(chunk, (frame: r<string>) => {
        let input: unknown;
        try {
          input = JSON.parse(frame);
        } catch {
          throw new Error("Coordinator command is not valid JSON");
        }
        if (OwnerReply.allows(input)) {
          void dispatch(input).catch(() => process.exit(1));
          return;
        }
        if (initializeInFlight || phaseInFlight)
          throw new Error("Coordinator command is already pending");
        const request = Initialize.allows(input)
          ? Initialize.assert(input)
          : Phase.assert(input);
        if (
          request.sessionId !== sessionId ||
          request.requestId.length === 0 ||
          seenCommandRequestIds.has(request.requestId)
        )
          throw new Error("Coordinator command request ID was reused");
        seenCommandRequestIds.add(request.requestId);
        if (Initialize.allows(input)) {
          if (coordinator !== null)
            throw new Error("Coordinator initialization is already pending");
          initializeInFlight = true;
        } else {
          phaseInFlight = true;
        }
        commandTail = commandTail
          .then(async () => {
            try {
              await dispatch(input);
            } finally {
              if (Initialize.allows(input)) initializeInFlight = false;
              else phaseInFlight = false;
            }
          })
          .catch(() => process.exit(1));
      });
    }
    await commandTail;
    decoder.finish();
  } finally {
    if (databases.control !== null) await databases.control.destroy();
    if (databases.tenant !== null) await databases.tenant.destroy();
  }
}

if (
  import.meta.main &&
  process.argv[2] === "--planned-local-upgrade-coordinator"
) {
  const sessionId = process.argv[3] ?? "";
  if (!ProcessId.allows(sessionId)) process.exit(1);
  void runCoordinator(sessionId).catch(() => {
    process.exitCode = 1;
  });
}
