import {
  OpaqueId,
  canonicalChatKey,
  type CanonicalChatRef,
} from "@telephone/contracts/source";

import {
  CanonicalUtcInstant,
  MemoryExtractionCandidate,
} from "@telephone/contracts/memory";

import type { CommitMemoryInput } from "../../storage/src/tenant.js";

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

export interface AdmittedCalendarEntry {
  id: string;
  memoryId: string;
  connectionId: string;
  chat: CanonicalChatRef;
}

export interface MemoryCommitMetadata {
  jobKey: string;
  receiptId: string;
  fundingGroupId: string;
  workerFence: number;
  memoryId: string;
  calendarEntryIds: readonly string[];
  recordedAt: string;
  extractionVersion: string;
}

export interface MemoryCandidateJob {
  connectionId: string;
  chat: CanonicalChatRef;
  sourceStartAt: string;
  sourceEndAt: string;
  admittedEvidence: readonly AdmittedMemoryEvidence[];
  supersedableMemories: readonly SupersedableMemory[];
  admittedCalendarEntries: readonly AdmittedCalendarEntry[];
}

export type MemoryCandidateValidation =
  | { kind: "valid"; input: CommitMemoryInput }
  | {
      kind: "invalid";
      reason:
        | "candidate_shape"
        | "citation_not_admitted"
        | "no_primary_citation"
        | "invalid_supersession"
        | "calendar_not_admitted";
    };

export function validateMemoryCandidate(
  candidate: unknown,
  job: r<MemoryCandidateJob>,
  metadata: r<MemoryCommitMetadata>,
): MemoryCandidateValidation {
  if (
    !CanonicalUtcInstant.allows(job.sourceStartAt) ||
    !CanonicalUtcInstant.allows(job.sourceEndAt) ||
    job.sourceStartAt >= job.sourceEndAt ||
    !OpaqueId.allows(job.connectionId)
  )
    throw new Error("Invalid memory job source interval");

  const start = Date.parse(job.sourceStartAt);
  const end = Date.parse(job.sourceEndAt);
  const chatKey = canonicalChatKey(job.chat);
  if (
    !MemoryExtractionCandidate.allows(candidate) ||
    !CanonicalUtcInstant.allows(metadata.recordedAt) ||
    ![
      metadata.memoryId,
      metadata.jobKey,
      metadata.receiptId,
      metadata.fundingGroupId,
      metadata.extractionVersion,
    ].every((value: string) => OpaqueId.allows(value)) ||
    metadata.calendarEntryIds.length !== candidate.calendar.length ||
    new Set(metadata.calendarEntryIds).size !==
      metadata.calendarEntryIds.length ||
    !metadata.calendarEntryIds.every((value: string) => OpaqueId.allows(value))
  )
    return { kind: "invalid", reason: "candidate_shape" };

  const cited = new Set<string>();
  let citedPrimary = false;
  for (const sourceRefId of candidate.sourceRefIds) {
    cited.add(sourceRefId);
    const evidence = job.admittedEvidence.find(
      (item: r<AdmittedMemoryEvidence>) => item.sourceRefId === sourceRefId,
    );
    if (
      evidence === undefined ||
      evidence.connectionId !== job.connectionId ||
      canonicalChatKey(evidence.chat) !== chatKey
    )
      return { kind: "invalid", reason: "citation_not_admitted" };
    if (evidence.primary) {
      const occurred =
        evidence.occurredAt === null ? NaN : Date.parse(evidence.occurredAt);
      if (
        evidence.occurredAt === null ||
        !CanonicalUtcInstant.allows(evidence.occurredAt) ||
        occurred < start ||
        occurred >= end
      ) {
        return { kind: "invalid", reason: "citation_not_admitted" };
      }
      citedPrimary = true;
    }
  }
  if (!citedPrimary) return { kind: "invalid", reason: "no_primary_citation" };

  for (const oldId of candidate.supersedesIds) {
    if (oldId === metadata.memoryId)
      return { kind: "invalid", reason: "invalid_supersession" };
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
  for (const value of candidate.calendar) {
    if (
      (value.kind === "instant" || value.kind === "range") &&
      !cited.has(value.timeZoneSourceRefId)
    ) {
      return { kind: "invalid", reason: "calendar_not_admitted" };
    }
    if (value.previousEntryId === null) continue;
    const previous = job.admittedCalendarEntries.find(
      (item: r<AdmittedCalendarEntry>) => item.id === value.previousEntryId,
    );
    if (
      metadata.calendarEntryIds.includes(value.previousEntryId) ||
      previous === undefined ||
      previous.connectionId !== job.connectionId ||
      canonicalChatKey(previous.chat) !== chatKey ||
      !candidate.supersedesIds.includes(previous.memoryId)
    ) {
      return { kind: "invalid", reason: "calendar_not_admitted" };
    }
  }

  const calendarEntries: CommitMemoryInput["calendarEntries"] =
    candidate.calendar.map(
      (
        value: r<MemoryExtractionCandidate["calendar"][number]>,
        index: number,
      ) => {
        const id = metadata.calendarEntryIds[index];
        if (id === undefined)
          throw new Error("Missing calendar commit identifier");
        return { id, value: { ...value } };
      },
    );
  return {
    kind: "valid",
    input: {
      jobKey: metadata.jobKey,
      receiptId: metadata.receiptId,
      fundingGroupId: metadata.fundingGroupId,
      workerFence: metadata.workerFence,
      memory: {
        id: metadata.memoryId,
        connectionId: job.connectionId,
        network: job.chat.network,
        accountId: job.chat.accountId,
        realmId: job.chat.realmId ?? null,
        conversationId: job.chat.conversationId,
        content: candidate.content,
        recordedAt: metadata.recordedAt,
        sourceStartAt: job.sourceStartAt,
        sourceEndAt: job.sourceEndAt,
        extractionVersion: metadata.extractionVersion,
      },
      sourceRefIds: [...candidate.sourceRefIds],
      supersedesIds: [...candidate.supersedesIds],
      calendarEntries,
    },
  };
}
