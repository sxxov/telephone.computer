import { type } from "arktype";

import {
  CalendarCandidate,
  CanonicalUtcInstant,
  MAX_MEMORY_SOURCE_REFS,
  MAX_MEMORY_SUPERSESSIONS,
  MemoryContent,
} from "@telephone/contracts/memory";
import {
  CanonicalChatRef,
  OpaqueId,
  canonicalChatKey,
} from "@telephone/contracts/source";

import type { MemoryCandidateJob } from "./validate.js";

export const MAX_EXTRACTION_SOURCE_TEXT_BYTES = 64 * 1024;
export const MAX_EXTRACTION_PACKET_BYTES = 256 * 1024;
export const MAX_EXTRACTION_CALENDAR_HEADS = 100;

const SourceMaterial = type({
  "+": "reject",
  sourceRefId: OpaqueId,
  connectionId: OpaqueId,
  chat: CanonicalChatRef,
  occurredAt: CanonicalUtcInstant.or("null"),
  primary: "boolean",
  normalizedText: type("string")
    .atMostLength(MAX_EXTRACTION_SOURCE_TEXT_BYTES)
    .narrow((text: r<string>) => text.trim().length > 0),
});
const PriorMemoryMaterial = type({
  "+": "reject",
  id: OpaqueId,
  connectionId: OpaqueId,
  chat: CanonicalChatRef,
  content: MemoryContent,
  recordedAt: CanonicalUtcInstant,
  sourceStartAt: CanonicalUtcInstant,
  sourceEndAt: CanonicalUtcInstant,
  extractionVersion: OpaqueId,
  sourceRefIds: OpaqueId.array()
    .atLeastLength(1)
    .atMostLength(MAX_MEMORY_SOURCE_REFS),
  superseded: "boolean",
  sourceInvalid: "boolean",
  calendarHeadIds: OpaqueId.array().atMostLength(MAX_EXTRACTION_CALENDAR_HEADS),
});
const PriorCalendarMaterial = type({
  "+": "reject",
  id: OpaqueId,
  memoryId: OpaqueId,
  connectionId: OpaqueId,
  chat: CanonicalChatRef,
  value: CalendarCandidate,
});

const JobShape = type({
  "+": "reject",
  connectionId: OpaqueId,
  chat: CanonicalChatRef,
  sourceStartAt: CanonicalUtcInstant,
  sourceEndAt: CanonicalUtcInstant,
  admittedEvidence: SourceMaterial.omit("normalizedText")
    .array()
    .atLeastLength(1)
    .atMostLength(MAX_MEMORY_SOURCE_REFS),
  supersedableMemories: PriorMemoryMaterial.pick("id", "connectionId", "chat")
    .array()
    .atMostLength(MAX_MEMORY_SUPERSESSIONS),
  admittedCalendarEntries: PriorCalendarMaterial.omit("value")
    .array()
    .atMostLength(MAX_EXTRACTION_CALENDAR_HEADS),
});

export const MemoryExtractionMaterial = type({
  "+": "reject",
  completeForJob: "boolean",
  sources: SourceMaterial.array().atMostLength(MAX_MEMORY_SOURCE_REFS),
  memories: PriorMemoryMaterial.array().atMostLength(MAX_MEMORY_SUPERSESSIONS),
  calendarEntries: PriorCalendarMaterial.array().atMostLength(
    MAX_EXTRACTION_CALENDAR_HEADS,
  ),
});
export type MemoryExtractionMaterial = typeof MemoryExtractionMaterial.infer;

export interface MemoryExtractionPacket {
  version: 1;
  job: MemoryCandidateJob;
  sources: MemoryExtractionMaterial["sources"];
  memories: MemoryExtractionMaterial["memories"];
  calendarEntries: MemoryExtractionMaterial["calendarEntries"];
  coverage: {
    kind: "complete_for_job";
    sourceCount: number;
    primaryCount: number;
    memoryCount: number;
    calendarCount: number;
  };
}

export type MemoryExtractionPacketResult =
  | { kind: "ready"; packet: MemoryExtractionPacket }
  | {
      kind: "invalid";
      reason:
        | "job_shape"
        | "evidence_shape"
        | "scope_mismatch"
        | "evidence_mismatch"
        | "incomplete_evidence"
        | "budget_exceeded";
    };

export function admitMemoryExtractionPacket(
  job: r<MemoryCandidateJob>,
  material: unknown,
): MemoryExtractionPacketResult {
  if (!JobShape.allows(job) || job.sourceStartAt >= job.sourceEndAt) {
    return { kind: "invalid", reason: "job_shape" };
  }
  const chatKey = canonicalChatKey(job.chat);
  let primaryCount = 0;
  const sourceIds = new Set<string>();
  for (const evidence of job.admittedEvidence) {
    if (sourceIds.has(evidence.sourceRefId)) {
      return { kind: "invalid", reason: "job_shape" };
    }
    sourceIds.add(evidence.sourceRefId);
    if (
      evidence.connectionId !== job.connectionId ||
      canonicalChatKey(evidence.chat) !== chatKey
    ) {
      return { kind: "invalid", reason: "scope_mismatch" };
    }
    if (evidence.primary) {
      if (
        evidence.occurredAt === null ||
        evidence.occurredAt < job.sourceStartAt ||
        evidence.occurredAt >= job.sourceEndAt
      ) {
        return { kind: "invalid", reason: "job_shape" };
      }
      primaryCount++;
    }
  }
  if (primaryCount === 0) return { kind: "invalid", reason: "job_shape" };
  const memoryIds = new Set<string>();
  for (const memory of job.supersedableMemories) {
    if (memoryIds.has(memory.id))
      return { kind: "invalid", reason: "job_shape" };
    memoryIds.add(memory.id);
    if (
      memory.connectionId !== job.connectionId ||
      canonicalChatKey(memory.chat) !== chatKey
    ) {
      return { kind: "invalid", reason: "scope_mismatch" };
    }
  }
  const calendarIds = new Set<string>();
  for (const entry of job.admittedCalendarEntries) {
    if (calendarIds.has(entry.id) || !memoryIds.has(entry.memoryId)) {
      return { kind: "invalid", reason: "job_shape" };
    }
    calendarIds.add(entry.id);
    if (
      entry.connectionId !== job.connectionId ||
      canonicalChatKey(entry.chat) !== chatKey
    ) {
      return { kind: "invalid", reason: "scope_mismatch" };
    }
  }
  if (!MemoryExtractionMaterial.allows(material)) {
    return { kind: "invalid", reason: "evidence_shape" };
  }
  if (!material.completeForJob) {
    return { kind: "invalid", reason: "incomplete_evidence" };
  }

  let lowerBoundBytes = 0;
  for (const source of material.sources) {
    if (
      Buffer.byteLength(source.normalizedText, "utf8") >
      MAX_EXTRACTION_SOURCE_TEXT_BYTES
    ) {
      return { kind: "invalid", reason: "budget_exceeded" };
    }
  }
  // Bound individual rows before allocating copies or the complete JSON string.
  for (const rows of [
    job.admittedEvidence,
    job.supersedableMemories,
    job.admittedCalendarEntries,
    material.sources,
    material.memories,
    material.calendarEntries,
  ]) {
    for (const row of rows) {
      lowerBoundBytes += Buffer.byteLength(JSON.stringify(row), "utf8");
      if (lowerBoundBytes > MAX_EXTRACTION_PACKET_BYTES) {
        return { kind: "invalid", reason: "budget_exceeded" };
      }
    }
  }

  const sources = new Map<
    string,
    MemoryExtractionMaterial["sources"][number]
  >();
  for (const source of material.sources) {
    if (
      source.connectionId !== job.connectionId ||
      canonicalChatKey(source.chat) !== chatKey
    ) {
      return { kind: "invalid", reason: "scope_mismatch" };
    }
    if (sources.has(source.sourceRefId) || !sourceIds.has(source.sourceRefId)) {
      return { kind: "invalid", reason: "evidence_mismatch" };
    }
    sources.set(source.sourceRefId, source);
  }
  const ownedSources: MemoryExtractionMaterial["sources"] = [];
  for (const evidence of job.admittedEvidence) {
    const source = sources.get(evidence.sourceRefId);
    if (source === undefined) {
      return { kind: "invalid", reason: "incomplete_evidence" };
    }
    if (
      source.occurredAt !== evidence.occurredAt ||
      source.primary !== evidence.primary
    ) {
      return { kind: "invalid", reason: "evidence_mismatch" };
    }
    ownedSources.push({ ...source, chat: { ...source.chat } });
  }

  const memories = new Map<
    string,
    MemoryExtractionMaterial["memories"][number]
  >();
  for (const memory of material.memories) {
    if (
      memory.connectionId !== job.connectionId ||
      canonicalChatKey(memory.chat) !== chatKey
    ) {
      return { kind: "invalid", reason: "scope_mismatch" };
    }
    if (memories.has(memory.id) || !memoryIds.has(memory.id)) {
      return { kind: "invalid", reason: "evidence_mismatch" };
    }
    if (
      memory.sourceStartAt >= memory.sourceEndAt ||
      new Set(memory.sourceRefIds).size !== memory.sourceRefIds.length
    ) {
      return { kind: "invalid", reason: "evidence_shape" };
    }
    memories.set(memory.id, memory);
  }
  const ownedMemories: MemoryExtractionMaterial["memories"] = [];
  const declaredHeads = new Set<string>();
  for (const prior of job.supersedableMemories) {
    const memory = memories.get(prior.id);
    if (memory === undefined) {
      return { kind: "invalid", reason: "incomplete_evidence" };
    }
    for (const id of memory.calendarHeadIds) {
      if (declaredHeads.has(id) || !calendarIds.has(id)) {
        return { kind: "invalid", reason: "evidence_mismatch" };
      }
      declaredHeads.add(id);
    }
    ownedMemories.push({
      ...memory,
      chat: { ...memory.chat },
      sourceRefIds: [...memory.sourceRefIds],
      calendarHeadIds: [...memory.calendarHeadIds],
    });
  }
  if (declaredHeads.size !== calendarIds.size) {
    return { kind: "invalid", reason: "incomplete_evidence" };
  }

  const entries = new Map<
    string,
    MemoryExtractionMaterial["calendarEntries"][number]
  >();
  for (const entry of material.calendarEntries) {
    if (
      entry.connectionId !== job.connectionId ||
      canonicalChatKey(entry.chat) !== chatKey
    ) {
      return { kind: "invalid", reason: "scope_mismatch" };
    }
    if (
      entries.has(entry.id) ||
      !calendarIds.has(entry.id) ||
      !memoryIds.has(entry.memoryId) ||
      (entry.value.previousEntryId !== null &&
        calendarIds.has(entry.value.previousEntryId))
    ) {
      return { kind: "invalid", reason: "evidence_mismatch" };
    }
    const memory = memories.get(entry.memoryId);
    if (memory === undefined || !memory.calendarHeadIds.includes(entry.id)) {
      return { kind: "invalid", reason: "evidence_mismatch" };
    }
    if (
      (entry.value.kind === "instant" || entry.value.kind === "range") &&
      !memory.sourceRefIds.includes(entry.value.timeZoneSourceRefId)
    ) {
      return { kind: "invalid", reason: "evidence_mismatch" };
    }
    entries.set(entry.id, entry);
  }
  const ownedEntries: MemoryExtractionMaterial["calendarEntries"] = [];
  for (const prior of job.admittedCalendarEntries) {
    const entry = entries.get(prior.id);
    if (entry === undefined) {
      return { kind: "invalid", reason: "incomplete_evidence" };
    }
    if (entry.memoryId !== prior.memoryId) {
      return { kind: "invalid", reason: "evidence_mismatch" };
    }
    ownedEntries.push({
      ...entry,
      chat: { ...entry.chat },
      value: { ...entry.value },
    });
  }

  const packet: MemoryExtractionPacket = {
    version: 1,
    job: {
      connectionId: job.connectionId,
      chat: { ...job.chat },
      sourceStartAt: job.sourceStartAt,
      sourceEndAt: job.sourceEndAt,
      admittedEvidence: job.admittedEvidence.map(
        (evidence: r<MemoryCandidateJob["admittedEvidence"][number]>) => ({
          ...evidence,
          chat: { ...evidence.chat },
        }),
      ),
      supersedableMemories: job.supersedableMemories.map(
        (memory: r<MemoryCandidateJob["supersedableMemories"][number]>) => ({
          ...memory,
          chat: { ...memory.chat },
        }),
      ),
      admittedCalendarEntries: job.admittedCalendarEntries.map(
        (entry: r<MemoryCandidateJob["admittedCalendarEntries"][number]>) => ({
          ...entry,
          chat: { ...entry.chat },
        }),
      ),
    },
    sources: ownedSources,
    memories: ownedMemories,
    calendarEntries: ownedEntries,
    coverage: {
      kind: "complete_for_job",
      sourceCount: ownedSources.length,
      primaryCount,
      memoryCount: ownedMemories.length,
      calendarCount: ownedEntries.length,
    },
  };
  if (
    Buffer.byteLength(JSON.stringify(packet), "utf8") >
    MAX_EXTRACTION_PACKET_BYTES
  ) {
    return { kind: "invalid", reason: "budget_exceeded" };
  }
  return { kind: "ready", packet };
}
