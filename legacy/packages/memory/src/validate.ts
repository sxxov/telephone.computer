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

export type MemoryCandidateInvalidReason =
  | "candidate_shape"
  | "citation_not_admitted"
  | "no_primary_citation"
  | "invalid_supersession"
  | "calendar_not_admitted";

export type MemoryCandidateValidation =
  | { kind: "valid"; input: CommitMemoryInput }
  | { kind: "invalid"; reason: MemoryCandidateInvalidReason };

export type MemoryExtractionValidation =
  | { kind: "valid"; candidate: MemoryExtractionCandidate }
  | { kind: "invalid"; reason: MemoryCandidateInvalidReason };

function assertMemoryJob(job: r<MemoryCandidateJob>): void {
  if (
    !CanonicalUtcInstant.allows(job.sourceStartAt) ||
    !CanonicalUtcInstant.allows(job.sourceEndAt) ||
    job.sourceStartAt >= job.sourceEndAt ||
    !OpaqueId.allows(job.connectionId)
  )
    throw new Error("Invalid memory job source interval");
}

function checkMemoryCitations(
  candidate: r<MemoryExtractionCandidate>,
  job: r<MemoryCandidateJob>,
): "citation_not_admitted" | "no_primary_citation" | null {
  const chatKey = canonicalChatKey(job.chat);
  const start = Date.parse(job.sourceStartAt);
  const end = Date.parse(job.sourceEndAt);
  let citedPrimary = false;
  for (const sourceRefId of candidate.sourceRefIds) {
    const evidence = job.admittedEvidence.find(
      (item: r<AdmittedMemoryEvidence>) => item.sourceRefId === sourceRefId,
    );
    if (
      evidence === undefined ||
      evidence.connectionId !== job.connectionId ||
      canonicalChatKey(evidence.chat) !== chatKey
    )
      return "citation_not_admitted";
    if (evidence.primary) {
      const occurred =
        evidence.occurredAt === null ? NaN : Date.parse(evidence.occurredAt);
      if (
        evidence.occurredAt === null ||
        !CanonicalUtcInstant.allows(evidence.occurredAt) ||
        occurred < start ||
        occurred >= end
      ) {
        return "citation_not_admitted";
      }
      citedPrimary = true;
    }
  }
  return citedPrimary ? null : "no_primary_citation";
}

function checkMemorySupersession(
  oldId: string,
  job: r<MemoryCandidateJob>,
): "invalid_supersession" | null {
  const prior = job.supersedableMemories.find(
    (item: r<SupersedableMemory>) => item.id === oldId,
  );
  if (
    prior === undefined ||
    prior.connectionId !== job.connectionId ||
    canonicalChatKey(prior.chat) !== canonicalChatKey(job.chat)
  ) {
    return "invalid_supersession";
  }
  return null;
}

function checkMemoryCalendar(
  value: r<MemoryExtractionCandidate["calendar"][number]>,
  candidate: r<MemoryExtractionCandidate>,
  job: r<MemoryCandidateJob>,
): "calendar_not_admitted" | null {
  if (
    (value.kind === "instant" || value.kind === "range") &&
    !candidate.sourceRefIds.includes(value.timeZoneSourceRefId)
  ) {
    return "calendar_not_admitted";
  }
  if (value.previousEntryId === null) return null;
  const previous = job.admittedCalendarEntries.find(
    (item: r<AdmittedCalendarEntry>) => item.id === value.previousEntryId,
  );
  if (
    previous === undefined ||
    previous.connectionId !== job.connectionId ||
    canonicalChatKey(previous.chat) !== canonicalChatKey(job.chat) ||
    !candidate.supersedesIds.includes(previous.memoryId)
  ) {
    return "calendar_not_admitted";
  }
  return null;
}

export function validateMemoryExtractionCandidate(
  candidate: unknown,
  job: r<MemoryCandidateJob>,
): MemoryExtractionValidation {
  assertMemoryJob(job);
  if (!MemoryExtractionCandidate.allows(candidate))
    return { kind: "invalid", reason: "candidate_shape" };
  const citationReason = checkMemoryCitations(candidate, job);
  if (citationReason !== null)
    return { kind: "invalid", reason: citationReason };
  for (const oldId of candidate.supersedesIds) {
    const reason = checkMemorySupersession(oldId, job);
    if (reason !== null) return { kind: "invalid", reason };
  }
  for (const value of candidate.calendar) {
    const reason = checkMemoryCalendar(value, candidate, job);
    if (reason !== null) return { kind: "invalid", reason };
  }
  return {
    kind: "valid",
    candidate: {
      content: candidate.content,
      sourceRefIds: [...candidate.sourceRefIds],
      supersedesIds: [...candidate.supersedesIds],
      calendar: candidate.calendar.map(
        (value: r<MemoryExtractionCandidate["calendar"][number]>) => ({
          ...value,
        }),
      ),
    },
  };
}

export function validateMemoryCandidate(
  candidate: unknown,
  job: r<MemoryCandidateJob>,
  metadata: r<MemoryCommitMetadata>,
): MemoryCandidateValidation {
  assertMemoryJob(job);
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
  const citationReason = checkMemoryCitations(candidate, job);
  if (citationReason !== null)
    return { kind: "invalid", reason: citationReason };
  for (const oldId of candidate.supersedesIds) {
    if (oldId === metadata.memoryId)
      return { kind: "invalid", reason: "invalid_supersession" };
    const reason = checkMemorySupersession(oldId, job);
    if (reason !== null) return { kind: "invalid", reason };
  }
  for (const value of candidate.calendar) {
    if (
      value.previousEntryId !== null &&
      metadata.calendarEntryIds.includes(value.previousEntryId)
    )
      return { kind: "invalid", reason: "calendar_not_admitted" };
    const reason = checkMemoryCalendar(value, candidate, job);
    if (reason !== null) return { kind: "invalid", reason };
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
