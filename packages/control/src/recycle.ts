import { createHash } from "node:crypto";
import {
  type Kysely,
  type Selectable,
  type Updateable,
  type Transaction,
  type ExpressionBuilder,
} from "kysely";
import {
  IngestResource,
  ingestResourceKey,
} from "@telephone/contracts/control";
import { OpaqueId } from "@telephone/contracts/source";
import {
  IngestLifecycleOperation,
  IngestReplacementCandidate,
  IngestResourceTuple,
  OldResourceInspection,
  OldResourceDestruction,
  CandidateInspection,
  CandidateCreation,
  CandidateVerification,
  type ReplacementRunResult,
  type ReplacementPageResult,
} from "@telephone/contracts/ingest-lifecycle";
import type { ControlSchema } from "../../storage/src/control.js";
import type { IngestReservationService } from "./ingest-reservations.js";
import {
  deriveIngestWorkerCredential,
  ingestWorkerCredentialDigest,
} from "./ingest-worker-credentials.js";

export interface IngestWorkerLifecycle {
  readonly authorityId: string;
  inspectOld(
    input: r<IngestLifecycleOperation>,
    signal: r<AbortSignal>,
  ): Promise<OldResourceInspection>;
  destroyOld(
    input: r<IngestLifecycleOperation>,
    signal: r<AbortSignal>,
  ): Promise<OldResourceDestruction>;
  inspectCandidate(
    input: r<IngestLifecycleOperation>,
    signal: r<AbortSignal>,
  ): Promise<CandidateInspection>;
  createCandidate(
    input: r<IngestLifecycleOperation>,
    signal: r<AbortSignal>,
  ): Promise<CandidateCreation>;
  verifyCandidate(
    input: r<IngestLifecycleOperation>,
    candidate: r<IngestReplacementCandidate>,
    signal: r<AbortSignal>,
  ): Promise<CandidateVerification>;
}

type Replacement = Selectable<ControlSchema["ingest_replacements"]>;
type Run = {
  abort: AbortController;
  deadline: number;
  claimId: string;
  claimFence: number;
};
function resourceFromKey(payload: string): IngestResource {
  const tuple = IngestResourceTuple.assert(JSON.parse(payload));
  return {
    slotId: tuple[0],
    workerId: tuple[1],
    machineId: tuple[2],
    volumeId: tuple[3],
    resourceGeneration: tuple[4],
  };
}

export class IngestRecycleManager {
  readonly #db: Kysely<ControlSchema>;
  readonly #reservations: IngestReservationService;
  readonly #lifecycle: IngestWorkerLifecycle;
  readonly #secret: string;
  readonly #runs = new Map<
    string,
    { promise: Promise<ReplacementRunResult>; abort: AbortController }
  >();
  readonly #calls = new Set<Promise<unknown>>();
  readonly #pages = new Set<Promise<void>>();
  #closing: Promise<void> | null = null;

  constructor(
    db: wr<Kysely<ControlSchema>>,
    reservations: wr<IngestReservationService>,
    lifecycle: wr<IngestWorkerLifecycle>,
    credentialSecret: string,
  ) {
    OpaqueId.assert(lifecycle.authorityId);
    if (credentialSecret.length < 32 || /[\r\n]/u.test(credentialSecret))
      throw new Error("Invalid ingest lifecycle credential secret");
    this.#db = db;
    this.#reservations = reservations;
    this.#lifecycle = lifecycle;
    this.#secret = credentialSecret;
    reservations.connectReplacementManager(this);
  }

  runReplacement(replacementId: string): Promise<ReplacementRunResult> {
    OpaqueId.assert(replacementId);
    if (this.#closing !== null)
      return Promise.reject(new Error("Ingest replacement manager closing"));
    const prior = this.#runs.get(replacementId);
    if (prior !== undefined) return prior.promise;
    const result = Promise.withResolvers<ReplacementRunResult>();
    const abort = new AbortController();
    this.#runs.set(replacementId, { promise: result.promise, abort });
    const finished = (value: re<ReplacementRunResult>): void => {
      this.#runs.delete(replacementId);
      result.resolve(value);
    };
    void this.#run(replacementId, abort).then(finished, () =>
      finished({ kind: "unknown" }),
    );
    return result.promise;
  }

  async #call<T>(
    run: r<Run>,
    work: r<(signal: r<AbortSignal>) => Promise<T>>,
  ): Promise<T> {
    if (
      this.#closing !== null ||
      run.abort.signal.aborted ||
      performance.now() >= run.deadline
    )
      throw new DOMException("Ingest replacement deadline", "TimeoutError");
    const limit = new AbortController();
    const signal = AbortSignal.any([run.abort.signal, limit.signal]);
    const interrupted = Promise.withResolvers<never>();
    const onAbort = (): void =>
      interrupted.reject(
        new DOMException(
          "Ingest lifecycle call interrupted",
          limit.signal.aborted ? "TimeoutError" : "AbortError",
        ),
      );
    signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(
      () => limit.abort(),
      Math.max(1, Math.min(5000, run.deadline - performance.now())),
    );
    let actual: Promise<T> | undefined;
    try {
      actual = work(signal);
      this.#calls.add(actual);
      const owned = actual;
      void owned.then(
        () => this.#calls.delete(owned),
        () => this.#calls.delete(owned),
      );
      return await Promise.race([actual, interrupted.promise]);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    }
  }

  #operation(row: r<Replacement>): IngestLifecycleOperation {
    return IngestLifecycleOperation.assert({
      replacementId: row.id,
      old: {
        reservationId: row.reservation_id,
        tenantId: row.tenant_id,
        resource: resourceFromKey(row.old_resource_payload),
        workerFence: row.old_worker_fence,
      },
      lifecycleAuthorityId: row.lifecycle_authority_id,
      candidateOperationId: row.candidate_operation_id,
      nextResourceGeneration: row.old_resource_generation + 1,
    });
  }

  #matches(
    result: r<{
      replacementId: string;
      candidateOperationId: string;
      oldResource: IngestResource;
    }>,
    operation: r<IngestLifecycleOperation>,
  ): boolean {
    return (
      result.replacementId === operation.replacementId &&
      result.candidateOperationId === operation.candidateOperationId &&
      ingestResourceKey(result.oldResource) ===
        ingestResourceKey(operation.old.resource)
    );
  }

  #validCandidate(
    candidate: r<IngestReplacementCandidate>,
    operation: r<IngestLifecycleOperation>,
  ): boolean {
    const old = operation.old.resource;
    const fresh = candidate.resource;
    const origin = new URL(candidate.workerOrigin);
    return (
      fresh.slotId === old.slotId &&
      fresh.resourceGeneration === operation.nextResourceGeneration &&
      fresh.workerId !== old.workerId &&
      fresh.machineId !== old.machineId &&
      fresh.volumeId !== old.volumeId &&
      origin.protocol === "https:" &&
      origin.origin === candidate.workerOrigin &&
      origin.username === "" &&
      origin.password === "" &&
      /^\/[a-z0-9/-]+$/u.test(candidate.wssPath) &&
      ingestWorkerCredentialDigest(
        deriveIngestWorkerCredential(this.#secret, fresh),
      ) === candidate.credentialDigest
    );
  }

  async #registryMatches(
    db: wr<Kysely<ControlSchema>>,
    row: r<Replacement>,
  ): Promise<boolean> {
    const registry = await db
      .selectFrom("tenants as tenant")
      .innerJoin(
        "tenant_operations as operation",
        "operation.tenant_id",
        "tenant.tenant_id",
      )
      .selectAll("operation")
      .select(["tenant.database_name", "tenant.ready", "tenant.schema_version"])
      .where("tenant.tenant_id", "=", row.tenant_id)
      .executeTakeFirst();
    return (
      registry !== undefined &&
      registry.database_name === row.owner_database_name &&
      createHash("sha256").update(JSON.stringify(registry)).digest("hex") ===
        row.owner_registry_digest
    );
  }

  async #current(id: string, run: r<Run>): Promise<Replacement | null> {
    if (
      this.#closing !== null ||
      run.abort.signal.aborted ||
      performance.now() >= run.deadline
    )
      return null;
    const row = await this.#db
      .selectFrom("ingest_replacements")
      .selectAll()
      .where("id", "=", id)
      .where("claim_id", "=", run.claimId)
      .where("claim_fence", "=", run.claimFence)
      .where("claim_expires_at", ">", new Date().toISOString())
      .executeTakeFirst();
    if (
      row === undefined ||
      row.phase === "complete" ||
      !(await this.#registryMatches(this.#db, row))
    )
      return null;
    const reservation = await this.#db
      .selectFrom("ingest_reservations")
      .selectAll()
      .where("id", "=", row.reservation_id)
      .executeTakeFirst();
    const slot = await this.#db
      .selectFrom("ingest_worker_slots")
      .selectAll()
      .where("id", "=", row.slot_id)
      .executeTakeFirst();
    if (
      reservation?.state !== "quarantined" ||
      reservation.tenant_id !== row.tenant_id ||
      reservation.resource_payload !== row.old_resource_payload ||
      reservation.worker_fence !== row.old_worker_fence ||
      slot === undefined ||
      slot.state !== (row.phase === "fencing" ? "quarantined" : "replacing") ||
      slot.resource_generation !== row.old_resource_generation ||
      slot.credential_digest !== row.old_credential_digest ||
      slot.lifecycle_authority_id !== row.lifecycle_authority_id ||
      ingestResourceKey({
        slotId: slot.id,
        workerId: slot.worker_id,
        machineId: slot.machine_id,
        volumeId: slot.volume_id,
        resourceGeneration: slot.resource_generation,
      }) !== row.old_resource_payload
    )
      return null;
    return row;
  }

  async #write(
    row: r<Replacement>,
    run: r<Run>,
    values: r<Updateable<ControlSchema["ingest_replacements"]>>,
  ): Promise<boolean> {
    if ((await this.#current(row.id, run)) === null) return false;
    const changed = await this.#db
      .updateTable("ingest_replacements")
      .set({ ...values, updated_at: new Date().toISOString() })
      .where("id", "=", row.id)
      .where("phase", "=", row.phase)
      .where("claim_id", "=", run.claimId)
      .where("claim_fence", "=", run.claimFence)
      .where("claim_expires_at", ">", new Date().toISOString())
      .executeTakeFirst();
    return changed.numUpdatedRows === 1n;
  }

  async #run(
    id: string,
    abort: wr<AbortController>,
  ): Promise<ReplacementRunResult> {
    const initial = await this.#db
      .selectFrom("ingest_replacements")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirst();
    if (initial === undefined) return { kind: "unavailable" };
    if (initial.phase === "complete") return { kind: "complete" };
    if (
      initial.lifecycle_authority_id !== this.#lifecycle.authorityId ||
      initial.claim_fence === Number.MAX_SAFE_INTEGER
    )
      return { kind: "unavailable" };
    const now = new Date().toISOString();
    const run: Run = {
      abort,
      deadline: performance.now() + 30000,
      claimId: crypto.randomUUID(),
      claimFence: initial.claim_fence + 1,
    };
    const claimed = await this.#db
      .updateTable("ingest_replacements")
      .set({
        claim_id: run.claimId,
        claim_fence: run.claimFence,
        claim_expires_at: new Date(Date.now() + 30000).toISOString(),
        updated_at: now,
      })
      .where("id", "=", id)
      .where("phase", "!=", "complete")
      .where("claim_fence", "=", initial.claim_fence)
      .where((eb: r<ExpressionBuilder<ControlSchema, "ingest_replacements">>) =>
        eb.or([eb("claim_id", "is", null), eb("claim_expires_at", "<=", now)]),
      )
      .executeTakeFirst();
    if (claimed.numUpdatedRows !== 1n) return { kind: "stale_claim" };
    const timer = setTimeout(() => abort.abort(), 30000);
    let failureCode: Replacement["failure_code"] = "owner_unavailable";
    try {
      if (initial.old_resource_generation === Number.MAX_SAFE_INTEGER) {
        failureCode = "generation_exhausted";
        return { kind: "unavailable" };
      }
      if ((await this.#current(id, run)) === null)
        return { kind: "stale_claim" };
      const fenced = await this.#call(run, () =>
        this.#reservations.fenceReplacement(id),
      );
      if (fenced.kind !== "fenced") {
        if (fenced.kind === "identity_mismatch")
          failureCode = "identity_mismatch";
        return { kind: "unavailable" };
      }
      while (true) {
        let row = await this.#current(id, run);
        if (row === null) return { kind: "stale_claim" };
        const operation = this.#operation(row);
        if (row.phase === "destroying") {
          failureCode = "destroy_unknown";
          if (row.destroy_dispatched_at === null) {
            if (
              !(await this.#write(row, run, {
                destroy_dispatched_at: new Date().toISOString(),
              }))
            )
              return { kind: "stale_claim" };
            row = await this.#current(id, run);
            if (row === null) return { kind: "stale_claim" };
          }
          let inspected = OldResourceInspection.assert(
            await this.#call(run, (signal: r<AbortSignal>) =>
              this.#lifecycle.inspectOld(operation, signal),
            ),
          );
          if (!this.#matches(inspected, operation)) {
            failureCode = "identity_mismatch";
            return { kind: "invalid_evidence" };
          }
          if (inspected.kind === "present") {
            if ((await this.#current(id, run)) === null)
              return { kind: "stale_claim" };
            const destroyed = OldResourceDestruction.assert(
              await this.#call(run, (signal: r<AbortSignal>) =>
                this.#lifecycle.destroyOld(operation, signal),
              ),
            );
            if (!this.#matches(destroyed, operation)) {
              failureCode = "identity_mismatch";
              return { kind: "invalid_evidence" };
            }
            if (destroyed.kind !== "acknowledged") return { kind: "unknown" };
            if ((await this.#current(id, run)) === null)
              return { kind: "stale_claim" };
            inspected = OldResourceInspection.assert(
              await this.#call(run, (signal: r<AbortSignal>) =>
                this.#lifecycle.inspectOld(operation, signal),
              ),
            );
          }
          if (!this.#matches(inspected, operation)) {
            failureCode = "identity_mismatch";
            return { kind: "invalid_evidence" };
          }
          if (inspected.kind !== "absent") return { kind: "unknown" };
          if (
            !(await this.#write(row, run, {
              phase: "creating",
              destroy_verified_at: inspected.verifiedAt,
              old_destruction_receipt_id: inspected.destructionReceiptId,
              old_destruction_verification_digest: inspected.verificationDigest,
              failure_code: null,
            }))
          )
            return { kind: "stale_claim" };
          continue;
        }
        if (row.phase === "creating") {
          failureCode = "create_unknown";
          const inspected = CandidateInspection.assert(
            await this.#call(run, (signal: r<AbortSignal>) =>
              this.#lifecycle.inspectCandidate(operation, signal),
            ),
          );
          if (!this.#matches(inspected, operation)) {
            failureCode = "identity_mismatch";
            return { kind: "invalid_evidence" };
          }
          let candidate: IngestReplacementCandidate;
          if (inspected.kind === "candidate")
            candidate = IngestReplacementCandidate.assert({
              ...inspected.candidate,
              resource: { ...inspected.candidate.resource },
            });
          else {
            if (inspected.kind !== "not_dispatched") return { kind: "unknown" };
            if (
              row.create_dispatched_at === null &&
              !(await this.#write(row, run, {
                create_dispatched_at: new Date().toISOString(),
              }))
            )
              return { kind: "stale_claim" };
            if ((await this.#current(id, run)) === null)
              return { kind: "stale_claim" };
            const created = CandidateCreation.assert(
              await this.#call(run, (signal: r<AbortSignal>) =>
                this.#lifecycle.createCandidate(operation, signal),
              ),
            );
            if (!this.#matches(created, operation)) {
              failureCode = "identity_mismatch";
              return { kind: "invalid_evidence" };
            }
            if (created.kind !== "candidate") return { kind: "unknown" };
            candidate = IngestReplacementCandidate.assert({
              ...created.candidate,
              resource: { ...created.candidate.resource },
            });
            row = await this.#current(id, run);
            if (row === null) return { kind: "stale_claim" };
          }
          if (!this.#validCandidate(candidate, operation)) {
            failureCode = "candidate_invalid";
            return { kind: "invalid_evidence" };
          }
          if (row.create_dispatched_at === null) {
            failureCode = "candidate_invalid";
            return { kind: "invalid_evidence" };
          }
          if (
            !(await this.#write(row, run, {
              phase: "verifying",
              candidate_resource_payload: ingestResourceKey(candidate.resource),
              candidate_worker_origin: candidate.workerOrigin,
              candidate_wss_path: candidate.wssPath,
              candidate_credential_digest: candidate.credentialDigest,
              candidate_creation_receipt_id: candidate.creationReceiptId,
              failure_code: null,
            }))
          )
            return { kind: "stale_claim" };
          continue;
        }
        if (row.phase !== "verifying") return { kind: "unavailable" };
        failureCode = "candidate_invalid";
        if (row.candidate_resource_payload === null)
          return { kind: "invalid_evidence" };
        const candidate = IngestReplacementCandidate.assert({
          resource: resourceFromKey(row.candidate_resource_payload),
          workerOrigin: row.candidate_worker_origin,
          wssPath: row.candidate_wss_path,
          credentialDigest: row.candidate_credential_digest,
          creationReceiptId: row.candidate_creation_receipt_id,
        });
        if (!this.#validCandidate(candidate, operation))
          return { kind: "invalid_evidence" };
        const verified = CandidateVerification.assert(
          await this.#call(run, (signal: r<AbortSignal>) =>
            this.#lifecycle.verifyCandidate(operation, candidate, signal),
          ),
        );
        if (!this.#matches(verified, operation)) {
          failureCode = "identity_mismatch";
          return { kind: "invalid_evidence" };
        }
        if (verified.kind === "invalid") return { kind: "invalid_evidence" };
        if (verified.kind !== "verified") {
          failureCode = "create_unknown";
          return { kind: "unknown" };
        }
        if (
          ingestResourceKey(verified.candidate.resource) !==
            ingestResourceKey(candidate.resource) ||
          verified.candidate.workerOrigin !== candidate.workerOrigin ||
          verified.candidate.wssPath !== candidate.wssPath ||
          verified.candidate.credentialDigest !== candidate.credentialDigest ||
          verified.candidate.creationReceiptId !== candidate.creationReceiptId
        )
          return { kind: "invalid_evidence" };
        if (
          !(await this.#write(row, run, {
            candidate_clean_receipt_id: verified.cleanReceiptId,
            candidate_verification_digest: verified.verificationDigest,
            candidate_verified_at: verified.verifiedAt,
            failure_code: null,
          }))
        )
          return { kind: "stale_claim" };
        if (
          (await this.#call(run, () => this.#reservations.fenceReplacement(id)))
            .kind !== "fenced"
        )
          return { kind: "invalid_evidence" };
        row = await this.#current(id, run);
        if (row === null) return { kind: "stale_claim" };
        return (await this.#publish(row, run, candidate))
          ? { kind: "complete" }
          : { kind: "stale_claim" };
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === "TimeoutError")
        failureCode = "deadline_exceeded";
      return { kind: "unknown" };
    } finally {
      clearTimeout(timer);
      const failed = await this.#db
        .selectFrom("ingest_replacements")
        .select("phase")
        .where("id", "=", id)
        .where("phase", "!=", "complete")
        .where("claim_id", "=", run.claimId)
        .where("claim_fence", "=", run.claimFence)
        .where("claim_expires_at", ">", new Date().toISOString())
        .executeTakeFirst();
      if (failed !== undefined && this.#closing === null)
        await this.#db
          .updateTable("ingest_replacements")
          .set({
            failure_code: failureCode,
            updated_at: new Date().toISOString(),
          })
          .where("id", "=", id)
          .where("phase", "=", failed.phase)
          .where("claim_id", "=", run.claimId)
          .where("claim_fence", "=", run.claimFence)
          .where("claim_expires_at", ">", new Date().toISOString())
          .execute();
      await this.#db
        .updateTable("ingest_replacements")
        .set({ claim_id: null, claim_expires_at: null })
        .where("id", "=", id)
        .where("phase", "!=", "complete")
        .where("claim_id", "=", run.claimId)
        .where("claim_fence", "=", run.claimFence)
        .execute();
    }
  }

  async #publish(
    row: r<Replacement>,
    run: r<Run>,
    candidate: r<IngestReplacementCandidate>,
  ): Promise<boolean> {
    if ((await this.#current(row.id, run)) === null) return false;
    return this.#db
      .transaction()
      .execute(async (trx: wr<Transaction<ControlSchema>>) => {
        const actual = await trx
          .selectFrom("ingest_replacements")
          .selectAll()
          .where("id", "=", row.id)
          .where("phase", "=", "verifying")
          .where("claim_id", "=", run.claimId)
          .where("claim_fence", "=", run.claimFence)
          .where("claim_expires_at", ">", new Date().toISOString())
          .executeTakeFirst();
        if (
          actual === undefined ||
          this.#closing !== null ||
          run.abort.signal.aborted ||
          performance.now() >= run.deadline ||
          JSON.stringify(actual) !== JSON.stringify(row) ||
          actual.tenant_terminal_digest === null ||
          actual.destroy_verified_at === null ||
          actual.candidate_verified_at === null ||
          actual.candidate_clean_receipt_id === null ||
          actual.candidate_verification_digest === null ||
          !(await this.#registryMatches(trx, row))
        )
          return false;
        const changed = await trx
          .updateTable("ingest_reservations")
          .set({ state: "retired" })
          .where("id", "=", row.reservation_id)
          .where("tenant_id", "=", row.tenant_id)
          .where("slot_id", "=", row.slot_id)
          .where("resource_payload", "=", row.old_resource_payload)
          .where("worker_fence", "is", row.old_worker_fence)
          .where("state", "=", "quarantined")
          .executeTakeFirst();
        if (changed.numUpdatedRows !== 1n) return false;
        const old = resourceFromKey(row.old_resource_payload);
        const slot = await trx
          .updateTable("ingest_worker_slots")
          .set({
            worker_id: candidate.resource.workerId,
            machine_id: candidate.resource.machineId,
            volume_id: candidate.resource.volumeId,
            resource_generation: candidate.resource.resourceGeneration,
            worker_origin: candidate.workerOrigin,
            wss_path: candidate.wssPath,
            credential_digest: candidate.credentialDigest,
            clean_receipt_id: actual.candidate_clean_receipt_id,
            verified_at: actual.candidate_verified_at,
            state: "available",
          })
          .where("id", "=", row.slot_id)
          .where("state", "=", "replacing")
          .where("worker_id", "=", old.workerId)
          .where("machine_id", "=", old.machineId)
          .where("volume_id", "=", old.volumeId)
          .where("resource_generation", "=", row.old_resource_generation)
          .where("credential_digest", "=", row.old_credential_digest)
          .where("lifecycle_authority_id", "=", row.lifecycle_authority_id)
          .executeTakeFirst();
        if (slot.numUpdatedRows !== 1n)
          throw new Error("Ingest replacement publication changed");
        const complete = await trx
          .updateTable("ingest_replacements")
          .set({
            phase: "complete",
            completed_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            claim_id: null,
            claim_expires_at: null,
            failure_code: null,
          })
          .where("id", "=", row.id)
          .where("phase", "=", "verifying")
          .where("claim_id", "=", run.claimId)
          .where("claim_fence", "=", run.claimFence)
          .where("claim_expires_at", ">", new Date().toISOString())
          .executeTakeFirst();
        if (complete.numUpdatedRows !== 1n)
          throw new Error("Ingest replacement claim changed");
        return true;
      });
  }

  async reconcilePendingReplacements(
    afterId: string,
    throughId: string,
  ): Promise<ReplacementPageResult> {
    if (this.#closing !== null)
      throw new Error("Ingest replacement manager closing");
    if (afterId.length > 256 || throughId.length > 256)
      throw new Error("Invalid replacement page");
    const pin = Promise.withResolvers<void>();
    this.#pages.add(pin.promise);
    try {
      const rows = await this.#db
        .selectFrom("ingest_replacements")
        .select("id")
        .where("phase", "!=", "complete")
        .where("id", ">", afterId)
        .where("id", "<=", throughId)
        .orderBy("id")
        .limit(64)
        .execute();
      for (const row of rows) await this.runReplacement(row.id);
      return {
        kind: "page",
        afterId: rows.at(-1)?.id ?? afterId,
        count: rows.length,
      };
    } finally {
      this.#pages.delete(pin.promise);
      pin.resolve();
    }
  }

  close(): Promise<void> {
    if (this.#closing !== null) return this.#closing;
    const completion = Promise.withResolvers<void>();
    this.#closing = completion.promise;
    for (const run of this.#runs.values()) run.abort.abort();
    const drain = async (): Promise<void> => {
      await Promise.allSettled([
        ...this.#pages,
        ...[...this.#runs.values()].map(
          (
            run: r<{
              promise: Promise<ReplacementRunResult>;
              abort: AbortController;
            }>,
          ) => run.promise,
        ),
      ]);
      await Promise.allSettled([...this.#calls]);
      this.#reservations.disconnectReplacementManager(this);
    };
    void drain().then(completion.resolve, completion.reject);
    return completion.promise;
  }
}
