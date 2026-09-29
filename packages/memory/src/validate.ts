import {
  OpaqueId,
  canonicalChatKey,
  type CanonicalChatRef,
} from "@telephone/contracts/source";

import type { CommitMemoryInput } from "../../storage/src/tenant.js";

function isCanonicalUtcInstant(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) {
    return false;
  }
  const timestamp = Date.parse(value);
  return (
    Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value
  );
}

export interface AdmittedMemoryEvidence {
  sourceRefId: string;
  connectionId: string;
  chat: CanonicalChatRef;
  occurredAt: string | null;
  primary: boolean;
}

export interface SupersedableMemory {
  id: string;
  connectionId: string;
  chat: CanonicalChatRef;
}

export interface MemoryCandidateJob {
  connectionId: string;
  chat: CanonicalChatRef;
  sourceStartAt: string;
  sourceEndAt: string;
  admittedEvidence: readonly AdmittedMemoryEvidence[];
  supersedableMemories: readonly SupersedableMemory[];
}

export type MemoryCandidateValidation =
  | { kind: "valid"; input: CommitMemoryInput }
  | {
      kind: "invalid";
      reason:
        | "candidate_shape"
        | "candidate_scope"
        | "citation_not_admitted"
        | "no_primary_citation"
        | "invalid_supersession";
    };

export function validateMemoryCandidate(
  input: r<CommitMemoryInput>,
  job: r<MemoryCandidateJob>,
): MemoryCandidateValidation {
  const start = Date.parse(job.sourceStartAt);
  const end = Date.parse(job.sourceEndAt);
  if (
    !isCanonicalUtcInstant(job.sourceStartAt) ||
    !isCanonicalUtcInstant(job.sourceEndAt) ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start >= end
  ) {
    throw new Error("Invalid memory job source interval");
  }

  const chatKey = canonicalChatKey(job.chat);
  const memory = input.memory;
  if (
    memory.connectionId !== job.connectionId ||
    memory.network !== job.chat.network ||
    memory.accountId !== job.chat.accountId ||
    memory.realmId !== (job.chat.realmId ?? null) ||
    memory.conversationId !== job.chat.conversationId
  ) {
    return { kind: "invalid", reason: "candidate_scope" };
  }
  if (
    !memory.content.trim() ||
    !isCanonicalUtcInstant(memory.recordedAt) ||
    !isCanonicalUtcInstant(memory.effectiveAt) ||
    input.sourceRefIds.length === 0 ||
    input.sourceRefIds.length > job.admittedEvidence.length ||
    (input.supersedesIds?.length ?? 0) > 100
  ) {
    return { kind: "invalid", reason: "candidate_shape" };
  }

  const cited = new Set<string>();
  let citedPrimary = false;
  for (const sourceRefId of input.sourceRefIds) {
    if (!OpaqueId.allows(sourceRefId) || cited.has(sourceRefId)) {
      return { kind: "invalid", reason: "citation_not_admitted" };
    }
    cited.add(sourceRefId);
    const evidence = job.admittedEvidence.find(
      (item: r<AdmittedMemoryEvidence>) => item.sourceRefId === sourceRefId,
    );
    if (
      evidence === undefined ||
      evidence.connectionId !== job.connectionId ||
      canonicalChatKey(evidence.chat) !== chatKey
    ) {
      return { kind: "invalid", reason: "citation_not_admitted" };
    }
    if (evidence.primary) {
      const occurred =
        evidence.occurredAt === null ? NaN : Date.parse(evidence.occurredAt);
      if (
        evidence.occurredAt === null ||
        !isCanonicalUtcInstant(evidence.occurredAt) ||
        !Number.isFinite(occurred) ||
        occurred < start ||
        occurred >= end
      ) {
        return { kind: "invalid", reason: "citation_not_admitted" };
      }
      citedPrimary = true;
    }
  }
  if (!citedPrimary) return { kind: "invalid", reason: "no_primary_citation" };

  const supersedesIds = input.supersedesIds ?? [];
  const supersedes = new Set<string>();
  for (const oldId of supersedesIds) {
    if (
      !OpaqueId.allows(oldId) ||
      oldId === memory.id ||
      supersedes.has(oldId)
    ) {
      return { kind: "invalid", reason: "invalid_supersession" };
    }
    supersedes.add(oldId);
    const prior = job.supersedableMemories.find(
      (item: r<SupersedableMemory>) => item.id === oldId,
    );
    if (
      prior === undefined ||
      prior.connectionId !== job.connectionId ||
      canonicalChatKey(prior.chat) !== chatKey
    ) {
      return { kind: "invalid", reason: "invalid_supersession" };
    }
  }

  return {
    kind: "valid",
    input: {
      ...input,
      memory: { ...memory },
      sourceRefIds: [...input.sourceRefIds],
      supersedesIds: [...supersedesIds],
    },
  };
}
