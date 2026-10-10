import {
  canonicalChatKey,
  OpaqueId,
  SourceMessageRef,
  sourcePartKey,
  type SourceMessageRef as SourceRef,
} from "@telephone/contracts/source";

import type {
  GroupCandidateCoverage,
  GroupCandidateResult,
  GroupCandidateScope,
  GroupMemoryCandidate,
} from "../../memory/src/retrieve.js";
import type { ResolvedSuggestionTarget } from "./cache.js";

const MAX_CONTEXT_BYTES = 32 * 1024;
const MAX_CONTEXT_CANDIDATES = 8;
const MAX_CONTEXT_REPLIES = 16;
const MAX_CONTEXT_CITATIONS = 64;

export interface SourceReplyObservation {
  source: SourceRef;
  replyTo: SourceRef;
  observedAt: string;
  text: string;
}

// The real caller must admit this owner-local snapshot before constructing it.
export interface AdmittedSourceContext {
  actorTenantId: string;
  groupId: string;
  accessRevision: number;
  ownerTenantId: string;
  sourceRefId: string;
  targetKey: string;
  target: SourceRef;
  sourceRevision: string;
  contextRevision: string;
  requestId: string;
  reservationId: string;
  workerFence: string;
  deadlineAtMs: number;
  sourceStatus: "active" | "deleted";
  observedAt: string;
  text: string;
  replies: readonly SourceReplyObservation[];
}

export interface SuggestionContextPacket {
  scope: GroupCandidateScope;
  target: ResolvedSuggestionTarget;
  source: {
    ownerTenantId: string;
    sourceRefId: string;
    target: SourceRef;
    observedAt: string;
    text: string;
    replies: SourceReplyObservation[];
    unresolvedReplyObservations: number;
  };
  memories: r<GroupMemoryCandidate[]>;
  coverage: GroupCandidateCoverage;
}

export type SuggestionContextResult =
  | { kind: "assembled"; packet: SuggestionContextPacket }
  | {
      kind:
        | "scope_mismatch"
        | "missing_target_context"
        | "conflicting_evidence"
        | "budget_exceeded";
    };

export function assembleSuggestionContext(
  target: r<ResolvedSuggestionTarget>,
  window: r<Extract<GroupCandidateResult, { kind: "candidates" }>>,
  source: r<AdmittedSourceContext>,
  nowMs: number,
): SuggestionContextResult {
  if (
    !Number.isFinite(nowMs) ||
    !Number.isFinite(source.deadlineAtMs) ||
    nowMs >= source.deadlineAtMs ||
    source.sourceStatus !== "active" ||
    source.text.trim() === "" ||
    !SourceMessageRef.allows(source.target)
  ) {
    return { kind: "missing_target_context" };
  }
  if (
    window.scope.actorId !== source.actorTenantId ||
    window.scope.groupId !== source.groupId ||
    window.scope.groupId !== target.groupId ||
    window.scope.accessRevision !== source.accessRevision ||
    source.ownerTenantId !== source.actorTenantId ||
    source.targetKey !== target.targetKey ||
    source.sourceRevision !== target.sourceRevision ||
    source.contextRevision !== target.contextRevision ||
    !OpaqueId.allows(source.ownerTenantId) ||
    !OpaqueId.allows(source.sourceRefId) ||
    !OpaqueId.allows(source.requestId) ||
    !OpaqueId.allows(source.reservationId) ||
    !OpaqueId.allows(source.workerFence) ||
    !target.mappings.some(
      (mapping: r<ResolvedSuggestionTarget["mappings"][number]>) =>
        mapping.ownerTenantId === source.ownerTenantId &&
        mapping.chatKey === canonicalChatKey(source.target.chat) &&
        mapping.sourceRefId === source.sourceRefId,
    )
  ) {
    return { kind: "scope_mismatch" };
  }
  const coverageValues = Object.values(window.coverage);
  if (
    coverageValues.some(
      (value: number) => !Number.isInteger(value) || value < 0,
    )
  ) {
    return { kind: "conflicting_evidence" };
  }
  if (
    window.candidates.length > MAX_CONTEXT_CANDIDATES ||
    source.replies.length > MAX_CONTEXT_REPLIES
  ) {
    return { kind: "budget_exceeded" };
  }

  const observedReplies: SourceReplyObservation[] = [];
  const replyKeys = new Set<string>();
  let unresolvedReplyObservations = 0;
  for (const reply of source.replies) {
    if (
      !SourceMessageRef.allows(reply.source) ||
      !SourceMessageRef.allows(reply.replyTo) ||
      canonicalChatKey(reply.source.chat) !==
        canonicalChatKey(source.target.chat)
    ) {
      return { kind: "scope_mismatch" };
    }
    const key = sourcePartKey(reply.source);
    if (replyKeys.has(key)) return { kind: "conflicting_evidence" };
    replyKeys.add(key);
    if (
      key === sourcePartKey(source.target) ||
      sourcePartKey(reply.replyTo) !== sourcePartKey(source.target) ||
      reply.text.trim() === ""
    ) {
      unresolvedReplyObservations++;
      continue;
    }
    observedReplies.push(reply);
  }

  const memories = new Set<string>();
  const assignments = new Map<string, string>();
  let citationCount = 0;
  for (const candidate of window.candidates) {
    const memoryKey = JSON.stringify([
      candidate.ownerTenantId,
      candidate.memory.id,
    ]);
    const assignmentKey = JSON.stringify([
      candidate.ownerTenantId,
      canonicalChatKey(candidate.chat),
      candidate.assignmentEpoch,
    ]);
    const previousAssignment = assignments.get(candidate.assignmentId);
    if (
      memories.has(memoryKey) ||
      (previousAssignment !== undefined &&
        previousAssignment !== assignmentKey) ||
      candidate.assignmentEpoch < 1 ||
      !Number.isInteger(candidate.assignmentEpoch) ||
      candidate.memory.sourceRefIds.length > 8 ||
      new Set(candidate.memory.sourceRefIds).size !==
        candidate.memory.sourceRefIds.length
    ) {
      return { kind: "conflicting_evidence" };
    }
    memories.add(memoryKey);
    assignments.set(candidate.assignmentId, assignmentKey);
    citationCount += candidate.memory.sourceRefIds.length;
  }
  if (window.coverage.visitedChats < assignments.size)
    return { kind: "conflicting_evidence" };
  if (citationCount > MAX_CONTEXT_CITATIONS) {
    return { kind: "budget_exceeded" };
  }

  const packet: SuggestionContextPacket = {
    scope: window.scope,
    target,
    source: {
      ownerTenantId: source.ownerTenantId,
      sourceRefId: source.sourceRefId,
      target: source.target,
      observedAt: source.observedAt,
      text: source.text,
      replies: observedReplies,
      unresolvedReplyObservations,
    },
    memories: window.candidates,
    coverage: window.coverage,
  };
  if (Buffer.byteLength(JSON.stringify(packet), "utf8") > MAX_CONTEXT_BYTES) {
    return { kind: "budget_exceeded" };
  }
  return { kind: "assembled", packet: structuredClone(packet) };
}
