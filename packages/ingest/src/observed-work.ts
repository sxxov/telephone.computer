import { createHash } from "node:crypto";
import {
  ObservedAttemptResult,
  ObservedClassificationResult,
  ObservedEffectResult,
  ObservedPriorHeads,
  ObservedWorkStep,
  SealedObservedWork,
  ObservedGroupMaterial,
  ObservedSuggestionAttempt,
  AcceptedPaidChatTerminal,
  ObservedMemberCommitted,
  ContinuedContextVerified,
  ContinuedKnownWork,
  ContinuedSuggestionReceipt,
  type ObservedContinuationStep,
} from "@telephone/contracts/observed-work";
import {
  IngestDenial,
  type RecordReceivedManifest,
  type UploadObservationBody,
  type IngestSocketGrant,
} from "@telephone/contracts/ingest";
import { LocalContextFound } from "@telephone/contracts/context";
import type { SourceMessageRef } from "@telephone/contracts/source";
import { sourcePartKey } from "@telephone/contracts/source";
import { admitMemoryExtractionPacket } from "../../memory/src/extraction-packet.js";
import {
  buildOpenAIMemoryRequest,
  extractOpenAIMemory,
} from "../../memory/src/openai-extraction.js";
import {
  buildOpenAIReplyabilityRequest,
  classifyOpenAIReplyability,
  OPENAI_REPLYABILITY_PROMPT,
} from "../../suggest/src/openai-replyability.js";
import {
  buildOpenAISuggestionRequest,
  generateOpenAISuggestion,
  type OpenAIRequest,
} from "../../suggest/src/openai-responses.js";
import { assembleSuggestionContext } from "../../suggest/src/context.js";
import {
  firstOriginalSemanticDigest,
  exactOriginalInstant,
} from "../../storage/src/source-original-identity.js";
import type { ContextOwnedResult } from "./server.js";

export interface ObservedWorkerJob {
  manifest: RecordReceivedManifest;
  body: UploadObservationBody;
  eligibleMemberIndices: readonly number[];
  deadline: number;
}

export interface ContinuedObservedWorkerJob {
  grant: IngestSocketGrant;
  continuationId: string;
  batchId: string;
  leaseId: string;
  leaseGeneration: number;
  body: UploadObservationBody;
  deadline: number;
}
interface ObservedPublicationJob {
  grant: IngestSocketGrant;
  body: UploadObservationBody;
  batchId: string;
  requestId: string;
  deadline: number;
}
type ObservedPublicationAuthority =
  | {
      kind: "original";
      claimId: string;
      rpc: (step: r<ObservedWorkStep>) => Promise<unknown>;
    }
  | {
      kind: "continued";
      continuationId: string;
      leaseId: string;
      leaseGeneration: number;
      rpc: (step: r<ObservedContinuationStep>) => Promise<unknown>;
    };

export async function processContinuedObservedWork(
  job: r<ContinuedObservedWorkerJob>,
  apiKey: string,
  request: r<OpenAIRequest>,
  providerTasks: wr<Set<Promise<void>>>,
  rpc: r<(step: r<ObservedContinuationStep>) => Promise<unknown>>,
  readContext: r<(source: r<SourceMessageRef>) => Promise<ContextOwnedResult>>,
  current: r<() => boolean>,
): Promise<AcceptedPaidChatTerminal | null> {
  if (!current() || apiKey.length === 0 || job.body.observations.length !== 1)
    return null;
  const member = job.body.observations[0];
  if (member?.kind !== "message" || member.originalMessageAt === null)
    return null;
  const semanticDigest = firstOriginalSemanticDigest(
    job.grant.scope.ownerConnectionId,
    member,
  );
  if (semanticDigest === null) return null;
  const context = await readObservedMemberContext(member, readContext, current);
  if (context === null || !current()) return null;
  const identity = {
    reservationId: job.grant.reservationId,
    grantId: job.grant.grantId,
    socketId: job.grant.socketId,
    continuationId: job.continuationId,
    batchId: job.batchId,
    memberIndex: 0 as const,
    semanticDigest,
  };
  const verified = ContinuedContextVerified.or(IngestDenial)
    .or({ kind: "'pending' | 'conflict'" })
    .assert(
      await rpc({
        ...identity,
        kind: "continue_context_proof",
        context: context.proof,
        foundRowDigest: createHash("sha256")
          .update("telephone.continuation-found-row.v1\0")
          .update(
            JSON.stringify([
              context.row.status,
              context.row.rowKind,
              context.row.sequence,
              [
                context.row.source.chat.network,
                context.row.source.chat.accountId,
                context.row.source.chat.conversationId,
                context.row.source.messageId,
                context.row.source.partId,
                context.row.source.revisionId ?? null,
              ],
              context.row.eventSourceTime,
              context.row.observedAt,
              context.row.originalMessageAt,
              context.row.text,
              context.row.mediaPresent,
              context.row.replyTo === null
                ? null
                : [
                    context.row.replyTo.chat.network,
                    context.row.replyTo.chat.accountId,
                    context.row.replyTo.chat.conversationId,
                    context.row.replyTo.messageId,
                    context.row.replyTo.partId ?? null,
                    context.row.replyTo.revisionId ?? null,
                  ],
            ]),
          )
          .digest("hex"),
      }),
    );
  if (
    verified.kind !== "context_verified" ||
    verified.continuationId !== job.continuationId ||
    !current()
  )
    return null;
  const known = ContinuedKnownWork.or(IngestDenial)
    .or({ kind: "'pending' | 'conflict'" })
    .assert(await rpc({ ...identity, kind: "continue_known_work" }));
  if (
    known.kind !== "known_work" ||
    known.continuationId !== job.continuationId ||
    known.sealed.kind !== "reused_complete" ||
    known.sealed.semanticDigest !== semanticDigest ||
    known.sealed.originalMessageAtExact !==
      exactOriginalInstant(member.originalMessageAt) ||
    !current()
  )
    return null;
  const result = await publishObservedMember(
    {
      grant: job.grant,
      body: job.body,
      batchId: job.batchId,
      requestId: job.continuationId,
      deadline: job.deadline,
    },
    {
      memberIndex: 0,
      sealed: known.sealed,
      classification: known.classification,
      row: context.row,
    },
    apiKey,
    request,
    providerTasks,
    {
      kind: "continued",
      continuationId: job.continuationId,
      leaseId: job.leaseId,
      leaseGeneration: job.leaseGeneration,
      rpc,
    },
    current,
  );
  return result?.kind === "committed" && current() ? result : null;
}

export async function processObservedWork(
  job: r<ObservedWorkerJob>,
  apiKey: string,
  request: r<OpenAIRequest>,
  providerTasks: wr<Set<Promise<void>>>,
  rpc: r<(step: r<ObservedWorkStep>) => Promise<unknown>>,
  readContext: r<(source: r<SourceMessageRef>) => Promise<ContextOwnedResult>>,
  current: r<() => boolean>,
): Promise<AcceptedPaidChatTerminal | null> {
  if (
    !current() ||
    apiKey.length === 0 ||
    job.eligibleMemberIndices.length !== job.body.observations.length ||
    job.eligibleMemberIndices.some(
      (index: number, ordinal: number) => index !== ordinal,
    )
  )
    return null;
  const firstIndex = job.eligibleMemberIndices[0];
  if (firstIndex === undefined) return null;
  const first = job.body.observations[firstIndex];
  if (first?.kind !== "message" || first.originalMessageAt === null)
    return null;
  const crossDay = job.eligibleMemberIndices.some((index: number) => {
    const member = job.body.observations[index];
    return (
      member?.kind !== "message" ||
      member.originalMessageAt === null ||
      member.originalMessageAt.slice(0, 10) !==
        first.originalMessageAt?.slice(0, 10)
    );
  });
  const prepared: PreparedObservedMember[] = [];
  for (const index of crossDay ? [firstIndex] : job.eligibleMemberIndices) {
    const member = await prepareObservedMember(
      job,
      index,
      apiKey,
      request,
      providerTasks,
      rpc,
      readContext,
      current,
    );
    if (member === null || !current()) return null;
    prepared.push(member);
  }
  for (const member of prepared) {
    const result = await publishObservedMember(
      {
        grant: job.manifest.grant,
        body: job.body,
        batchId: job.manifest.declaration.batchId,
        requestId: job.manifest.claimId,
        deadline: job.deadline,
      },
      member,
      apiKey,
      request,
      providerTasks,
      { kind: "original", claimId: job.manifest.claimId, rpc },
      current,
    );
    if (result === null || !current()) return null;
    if (result.kind === "committed") return result;
  }
  return null;
}

interface PreparedObservedMember {
  memberIndex: number;
  sealed: SealedObservedWork;
  classification: Extract<ObservedClassificationResult, { kind: "classified" }>;
  row: LocalContextFound;
}

async function readObservedMemberContext(
  member: r<
    Extract<UploadObservationBody["observations"][number], { kind: "message" }>
  >,
  readContext: r<(source: r<SourceMessageRef>) => Promise<ContextOwnedResult>>,
  current: r<() => boolean>,
) {
  if (member.originalMessageAt === null) return null;
  const context = await readContext(member.source);
  if (
    !current() ||
    context.kind !== "local_partial" ||
    context.result.kind !== "ids" ||
    context.result.items.length !== 1
  )
    return null;
  const item = context.result.items[0];
  if (item === undefined || item.status !== "found") return null;
  const row = LocalContextFound.assert(item.row);
  if (
    sourcePartKey(row.source) !== sourcePartKey(member.source) ||
    row.source.revisionId !== undefined ||
    row.sequence !== member.sequence ||
    row.text !== member.text ||
    row.mediaPresent ||
    row.originalMessageAt === null ||
    exactOriginalInstant(row.originalMessageAt) !==
      exactOriginalInstant(member.originalMessageAt) ||
    exactOriginalInstant(row.eventSourceTime) !==
      exactOriginalInstant(member.sourceTimestamp) ||
    (row.replyTo === null
      ? member.replyTo !== undefined
      : member.replyTo === undefined ||
        sourcePartKey(row.replyTo) !== sourcePartKey(member.replyTo) ||
        row.replyTo.revisionId !== member.replyTo.revisionId)
  )
    return null;
  return { row, proof: context.proof };
}

async function prepareObservedMember(
  job: r<ObservedWorkerJob>,
  memberIndex: number,
  apiKey: string,
  request: r<OpenAIRequest>,
  providerTasks: wr<Set<Promise<void>>>,
  rpc: r<(step: r<ObservedWorkStep>) => Promise<unknown>>,
  readContext: r<(source: r<SourceMessageRef>) => Promise<ContextOwnedResult>>,
  current: r<() => boolean>,
): Promise<PreparedObservedMember | null> {
  if (!current()) return null;
  const member = job.body.observations[memberIndex];
  if (
    member === undefined ||
    member.kind !== "message" ||
    member.originalMessageAt === null
  )
    return null;
  const semanticDigest = firstOriginalSemanticDigest(
    job.manifest.grant.scope.ownerConnectionId,
    member,
  );
  if (semanticDigest === null || !current()) return null;
  const context = await readObservedMemberContext(member, readContext, current);
  if (context === null) return null;
  const { row } = context;
  const identity = {
    reservationId: job.manifest.grant.reservationId,
    grantId: job.manifest.grant.grantId,
    socketId: job.manifest.grant.socketId,
    claimId: job.manifest.claimId,
    batchId: job.manifest.declaration.batchId,
    memberIndex,
    digestVersion: 1 as const,
    semanticDigest,
  };
  const sealed = SealedObservedWork.or(IngestDenial)
    .or({ kind: "'pending' | 'conflict'" })
    .assert(
      await rpc({
        ...identity,
        kind: "seal",
        eligibleMemberIndices: [...job.eligibleMemberIndices],
        context: context.proof,
      }),
    );
  if (
    !("workKey" in sealed) ||
    !current() ||
    sealed.semanticDigest !== semanticDigest ||
    sealed.originalMessageAtExact !==
      exactOriginalInstant(member.originalMessageAt)
  )
    return null;
  const work = { ...identity, workKey: sealed.workKey };
  if (sealed.kind !== "reused_complete") {
    const prior = ObservedPriorHeads.or(IngestDenial)
      .or({ kind: "'pending' | 'conflict'" })
      .assert(await rpc({ ...work, kind: "prior_heads" }));
    if (
      prior.kind !== "prior_heads" ||
      prior.workKey !== work.workKey ||
      !current()
    )
      return null;
    const source = {
      sourceRefId: sealed.sourceRefId,
      connectionId: job.manifest.grant.scope.ownerConnectionId,
      chat: job.manifest.grant.scope.chat,
      occurredAt: sealed.occurredAt,
      primary: true,
    };
    const admitted = admitMemoryExtractionPacket(
      {
        connectionId: source.connectionId,
        chat: source.chat,
        sourceStartAt: sealed.sourceStartAt,
        sourceEndAt: sealed.sourceEndAt,
        admittedEvidence: [source],
        supersedableMemories: prior.memories.map(
          (head: r<(typeof prior.memories)[number]>) => ({
            id: head.id,
            connectionId: head.connectionId,
            chat: head.chat,
          }),
        ),
        admittedCalendarEntries: prior.calendarEntries.map(
          (head: r<(typeof prior.calendarEntries)[number]>) => ({
            id: head.id,
            memoryId: head.memoryId,
            connectionId: head.connectionId,
            chat: head.chat,
          }),
        ),
      },
      {
        completeForJob: true,
        sources: [{ ...source, normalizedText: row.text }],
        memories: prior.memories,
        calendarEntries: prior.calendarEntries,
      },
    );
    if (admitted.kind !== "ready") return null;
    const built = buildOpenAIMemoryRequest(admitted.packet);
    if (built.kind !== "ready" || !current()) return null;
    const inputDigest = createHash("sha256")
      .update(JSON.stringify(built.request))
      .digest("hex");
    const attemptDeadlineAt = Math.min(
      job.deadline,
      performance.now() + 20_000,
    );
    const attempt = ObservedAttemptResult.or(IngestDenial).assert(
      await rpc({
        ...work,
        kind: "reserve_extraction",
        inputDigest,
        deadlineAt: new Date(
          Date.now() + Math.floor(attemptDeadlineAt - performance.now()),
        ).toISOString(),
      }),
    );
    if (attempt.kind !== "reused_complete") {
      if (
        attempt.kind !== "reserved" ||
        !current() ||
        performance.now() >= attemptDeadlineAt
      )
        return null;
      const result = await extractOpenAIMemory(
        admitted.packet,
        apiKey,
        attemptDeadlineAt,
        request,
        providerTasks,
      );
      const settlement = ObservedEffectResult.or(IngestDenial).assert(
        await rpc({
          ...work,
          kind: "settle_extraction",
          attemptId: attempt.attemptId,
          inputDigest,
          resultKind: result.kind,
          usage: result.usage,
        }),
      );
      if (
        settlement.kind !== "settled" ||
        !current() ||
        (result.kind !== "candidate" && result.kind !== "no_candidate")
      )
        return null;
      const committed = ObservedEffectResult.or(IngestDenial).assert(
        await rpc({
          ...work,
          kind: "commit_extraction",
          attemptId: attempt.attemptId,
          inputDigest,
          candidate: result.kind === "candidate" ? result.candidate : null,
        }),
      );
      if (committed.kind !== "committed" || !current()) return null;
    }
  }
  const window = { targetText: row.text, precedingTexts: [] };
  const classifier = buildOpenAIReplyabilityRequest(window);
  if (classifier.kind !== "ready" || !current()) return null;
  const inputDigest = createHash("sha256")
    .update(JSON.stringify(classifier.request))
    .digest("hex");
  const classificationRevision = createHash("sha256")
    .update("telephone.observed-classification.v1\0")
    .update(
      JSON.stringify([
        sealed.sourceRefId,
        OPENAI_REPLYABILITY_PROMPT,
        inputDigest,
      ]),
    )
    .digest("hex");
  const attemptDeadlineAt = Math.min(job.deadline, performance.now() + 20_000);
  const attempt = ObservedAttemptResult.or(ObservedClassificationResult)
    .or(IngestDenial)
    .assert(
      await rpc({
        ...work,
        kind: "reserve_classification",
        classificationRevision,
        inputDigest,
        deadlineAt: new Date(
          Date.now() + Math.floor(attemptDeadlineAt - performance.now()),
        ).toISOString(),
      }),
    );
  let classification: ObservedClassificationResult;
  if (attempt.kind === "classified") classification = attempt;
  else {
    if (
      attempt.kind !== "reserved" ||
      !current() ||
      performance.now() >= attemptDeadlineAt
    )
      return null;
    const completion = Promise.withResolvers<void>();
    providerTasks.add(completion.promise);
    const actual = classifyOpenAIReplyability(window, apiKey, request);
    const finish = (): void => {
      providerTasks.delete(completion.promise);
      completion.resolve();
    };
    void actual.then(finish, finish);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      actual,
      new Promise<{ kind: "transport_error"; usage: { kind: "unknown" } }>(
        (
          resolve: r<
            (
              value: r<{ kind: "transport_error"; usage: { kind: "unknown" } }>,
            ) => void
          >,
        ) => {
          timer = setTimeout(
            () =>
              resolve({ kind: "transport_error", usage: { kind: "unknown" } }),
            Math.max(1, attemptDeadlineAt - performance.now()),
          );
        },
      ),
    ]).finally(() => clearTimeout(timer));
    const settlement = ObservedEffectResult.or(IngestDenial).assert(
      await rpc({
        ...work,
        kind: "settle_classification",
        attemptId: attempt.attemptId,
        inputDigest,
        resultKind: result.kind,
        usage: result.usage,
      }),
    );
    if (settlement.kind !== "settled" || !current() || result.kind !== "ready")
      return null;
    const committed = ObservedClassificationResult.or(IngestDenial).assert(
      await rpc({
        ...work,
        kind: "commit_classification",
        attemptId: attempt.attemptId,
        inputDigest,
        classificationRevision,
        replyable: result.replyable,
      }),
    );
    if (committed.kind !== "classified") return null;
    classification = committed;
  }
  if (classification.kind !== "classified" || !current()) return null;
  return {
    memberIndex,
    sealed,
    classification,
    row: LocalContextFound.assert(JSON.parse(JSON.stringify(row))),
  };
}

async function publishObservedMember(
  job: r<ObservedPublicationJob>,
  prepared: r<PreparedObservedMember>,
  apiKey: string,
  request: r<OpenAIRequest>,
  providerTasks: wr<Set<Promise<void>>>,
  authority: r<ObservedPublicationAuthority>,
  current: r<() => boolean>,
): Promise<ObservedMemberCommitted | AcceptedPaidChatTerminal | null> {
  if (!current()) return null;
  const { memberIndex, sealed, classification, row } = prepared;
  if (authority.kind === "continued" && memberIndex !== 0) return null;
  const member = job.body.observations[memberIndex];
  if (member?.kind !== "message") return null;
  const work = {
    reservationId: job.grant.reservationId,
    grantId: job.grant.grantId,
    socketId: job.grant.socketId,
    batchId: job.batchId,
    memberIndex,
    semanticDigest: sealed.semanticDigest,
    workKey: sealed.workKey,
  };
  const material = ObservedGroupMaterial.or(IngestDenial)
    .or({ kind: "'pending' | 'conflict'" })
    .assert(
      authority.kind === "original"
        ? await authority.rpc({
            ...work,
            claimId: authority.claimId,
            digestVersion: 1,
            kind: "group_material",
            classificationReceiptId: classification.receiptId,
          })
        : await authority.rpc({
            ...work,
            memberIndex: 0,
            kind: "continue_group_material",
            continuationId: authority.continuationId,
            leaseId: authority.leaseId,
            leaseGeneration: authority.leaseGeneration,
            groupId: job.grant.scope.groupId,
            targetChatId: job.grant.scope.chat.conversationId,
            classificationReceiptId: classification.receiptId,
          }),
    );
  if (
    material.kind !== "group_material" ||
    material.workKey !== work.workKey ||
    material.classificationReceiptId !== classification.receiptId ||
    material.effectiveReplyable !== classification.effectiveReplyable ||
    !current()
  )
    return null;
  const assembled = assembleSuggestionContext(
    material.target,
    material.window,
    {
      actorTenantId: job.grant.scope.actorId,
      groupId: job.grant.scope.groupId,
      accessRevision: job.grant.scope.accessRevision,
      ownerTenantId: job.grant.scope.actorId,
      sourceRefId: sealed.sourceRefId,
      targetKey: material.target.targetKey,
      target: member.source,
      sourceRevision: material.target.sourceRevision,
      contextRevision: material.target.contextRevision,
      requestId: job.requestId,
      reservationId: job.grant.reservationId,
      workerFence: String(job.grant.workerFence),
      deadlineAtMs: Date.now() + job.deadline - performance.now(),
      sourceStatus: "active",
      observedAt: row.eventSourceTime,
      text: row.text,
      replies: [],
    },
    Date.now(),
  );
  if (assembled.kind !== "assembled" || !current()) return null;
  const built = material.effectiveReplyable
    ? buildOpenAISuggestionRequest(assembled.packet)
    : null;
  if (built !== null && built.kind !== "ready") return null;
  const suggestionInputDigest = createHash("sha256")
    .update(
      material.effectiveReplyable
        ? JSON.stringify(built?.kind === "ready" ? built.request : null)
        : JSON.stringify(["no_suggestion", classification.receiptId]),
    )
    .digest("hex");
  const attemptDeadlineAt = Math.min(job.deadline, performance.now() + 20_000);
  const suggestion = ObservedSuggestionAttempt.or(IngestDenial)
    .or({ kind: "'pending' | 'conflict'" })
    .assert(
      authority.kind === "original"
        ? await authority.rpc({
            ...work,
            claimId: authority.claimId,
            digestVersion: 1,
            kind: "reserve_suggestion",
            classificationReceiptId: classification.receiptId,
            materialDigest: material.materialDigest,
            inputDigest: suggestionInputDigest,
            deadlineAt: new Date(
              Date.now() + Math.floor(attemptDeadlineAt - performance.now()),
            ).toISOString(),
          })
        : await authority.rpc({
            ...work,
            memberIndex: 0,
            kind: "continue_reserve_suggestion",
            continuationId: authority.continuationId,
            leaseId: authority.leaseId,
            leaseGeneration: authority.leaseGeneration,
            groupId: job.grant.scope.groupId,
            targetChatId: job.grant.scope.chat.conversationId,
            classificationReceiptId: classification.receiptId,
            materialDigest: material.materialDigest,
            inputDigest: suggestionInputDigest,
            deadlineAt: new Date(
              Date.now() + Math.floor(attemptDeadlineAt - performance.now()),
            ).toISOString(),
          }),
    );
  if (
    !("attemptId" in suggestion) ||
    suggestion.inputDigest !== suggestionInputDigest ||
    !current()
  )
    return null;
  if (suggestion.kind === "existing_pending") return null;
  let text: string | null = null;
  if (material.effectiveReplyable && suggestion.kind === "reserved") {
    if (performance.now() >= attemptDeadlineAt) return null;
    const completion = Promise.withResolvers<void>();
    providerTasks.add(completion.promise);
    const actual = generateOpenAISuggestion(assembled.packet, apiKey, request);
    const finish = (): void => {
      providerTasks.delete(completion.promise);
      completion.resolve();
    };
    void actual.then(finish, finish);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const result = await Promise.race([
      actual,
      new Promise<{ kind: "transport_error"; usage: { kind: "unknown" } }>(
        (
          resolve: r<
            (
              value: r<{ kind: "transport_error"; usage: { kind: "unknown" } }>,
            ) => void
          >,
        ) => {
          timer = setTimeout(
            () =>
              resolve({ kind: "transport_error", usage: { kind: "unknown" } }),
            Math.max(1, attemptDeadlineAt - performance.now()),
          );
        },
      ),
    ]).finally(() => clearTimeout(timer));
    const settlement = ObservedEffectResult.or(ContinuedSuggestionReceipt)
      .or(IngestDenial)
      .assert(
        authority.kind === "original"
          ? await authority.rpc({
              ...work,
              claimId: authority.claimId,
              digestVersion: 1,
              kind: "settle_suggestion",
              attemptId: suggestion.attemptId,
              inputDigest: suggestionInputDigest,
              resultKind: result.kind,
              usage: result.usage,
            })
          : await authority.rpc({
              ...work,
              memberIndex: 0,
              kind: "continue_settle_suggestion",
              continuationId: authority.continuationId,
              leaseId: authority.leaseId,
              leaseGeneration: authority.leaseGeneration,
              groupId: job.grant.scope.groupId,
              targetChatId: job.grant.scope.chat.conversationId,
              classificationReceiptId: classification.receiptId,
              materialDigest: material.materialDigest,
              inputDigest: suggestionInputDigest,
              attemptId: suggestion.attemptId,
              resultKind: result.kind,
              usage: result.usage,
              text: result.kind === "ready" ? result.text : null,
            }),
      );
    if (
      (authority.kind === "original"
        ? settlement.kind !== "settled"
        : settlement.kind !== "group_receipt" ||
          settlement.attemptId !== suggestion.attemptId) ||
      result.kind !== "ready" ||
      !current()
    )
      return null;
    text = result.text;
  }
  if (!current()) return null;
  const result = AcceptedPaidChatTerminal.or(ObservedMemberCommitted)
    .or(IngestDenial)
    .or({ kind: "'pending' | 'conflict'" })
    .assert(
      authority.kind === "original"
        ? await authority.rpc({
            ...work,
            claimId: authority.claimId,
            digestVersion: 1,
            kind: "finalize",
            classificationReceiptId: classification.receiptId,
            materialDigest: material.materialDigest,
            attemptId: suggestion.attemptId,
            inputDigest: suggestionInputDigest,
            text,
          })
        : await authority.rpc({
            ...work,
            memberIndex: 0,
            kind: "continue_finalize",
            continuationId: authority.continuationId,
            leaseId: authority.leaseId,
            leaseGeneration: authority.leaseGeneration,
            groupId: job.grant.scope.groupId,
            targetChatId: job.grant.scope.chat.conversationId,
            classificationReceiptId: classification.receiptId,
            materialDigest: material.materialDigest,
            inputDigest: suggestionInputDigest,
            attemptId: suggestion.attemptId,
          }),
    );
  if (!current()) return null;
  if (result.kind === "committed") return result;
  if (
    result.kind !== "member_committed" ||
    result.batchId !== work.batchId ||
    result.memberIndex !== memberIndex ||
    result.workKey !== sealed.workKey ||
    result.snapshotId !== sealed.snapshotId
  )
    return null;
  return result;
}
