import { CanonicalUtcInstant } from "@telephone/contracts/memory";
import { OpaqueId, canonicalChatKey } from "@telephone/contracts/source";

import type { CommitNoMemoryInput } from "../../storage/src/tenant.js";
import {
  admitMemoryExtractionPacket,
  type MemoryExtractionPacket,
} from "./extraction-packet.js";
import {
  OPENAI_EXTRACTION_MODEL,
  OPENAI_EXTRACTION_PROMPT,
  type OpenAIMemoryExtractionResult,
} from "./openai-extraction.js";
import type { MemoryCandidateJob } from "./validate.js";

export interface NoMemoryCommitMetadata {
  jobKey: string;
  receiptId: string;
  fundingGroupId: string;
  workerFence: number;
  extractionVersion: string;
  completedAt: string;
}

export function prepareNoMemoryCommit(
  packet: r<MemoryExtractionPacket>,
  result: r<OpenAIMemoryExtractionResult>,
  metadata: r<NoMemoryCommitMetadata>,
):
  | { kind: "ready"; input: CommitNoMemoryInput }
  | { kind: "invalid"; reason: "packet" | "result" | "metadata" } {
  if (packet.version !== 1 || packet.coverage?.kind !== "complete_for_job") {
    return { kind: "invalid", reason: "packet" };
  }
  const material = {
    completeForJob: true,
    sources: packet.sources,
    memories: packet.memories,
    calendarEntries: packet.calendarEntries,
  };
  const admission = admitMemoryExtractionPacket(packet.job, material);
  if (admission.kind !== "ready") return { kind: "invalid", reason: "packet" };
  const owned = admission.packet;
  if (
    packet.coverage.sourceCount !== owned.coverage.sourceCount ||
    packet.coverage.primaryCount !== owned.coverage.primaryCount ||
    packet.coverage.memoryCount !== owned.coverage.memoryCount ||
    packet.coverage.calendarCount !== owned.coverage.calendarCount
  )
    return { kind: "invalid", reason: "packet" };
  if (
    result.kind !== "no_candidate" ||
    result.model !== OPENAI_EXTRACTION_MODEL ||
    result.promptVersion !== OPENAI_EXTRACTION_PROMPT ||
    result.usage.kind !== "known"
  )
    return { kind: "invalid", reason: "result" };
  const usage = result.usage;
  if (
    !Number.isSafeInteger(usage.inputTokens) ||
    usage.inputTokens < 0 ||
    !Number.isSafeInteger(usage.outputTokens) ||
    usage.outputTokens < 0 ||
    !Number.isSafeInteger(usage.totalTokens) ||
    usage.totalTokens < 0 ||
    !Number.isSafeInteger(usage.inputTokens + usage.outputTokens) ||
    usage.inputTokens + usage.outputTokens !== usage.totalTokens
  )
    return { kind: "invalid", reason: "result" };
  const resultAdmission = admitMemoryExtractionPacket(result.job, material);
  if (resultAdmission.kind !== "ready")
    return { kind: "invalid", reason: "result" };
  const job = owned.job;
  const returned = resultAdmission.packet.job;
  // Each re-admission already proves every descriptor has its job's common scope.
  if (
    job.connectionId !== returned.connectionId ||
    canonicalChatKey(job.chat) !== canonicalChatKey(returned.chat) ||
    job.sourceStartAt !== returned.sourceStartAt ||
    job.sourceEndAt !== returned.sourceEndAt ||
    job.admittedEvidence.length !== returned.admittedEvidence.length ||
    job.supersedableMemories.length !== returned.supersedableMemories.length ||
    job.admittedCalendarEntries.length !==
      returned.admittedCalendarEntries.length ||
    !job.admittedEvidence.every(
      (
        source: r<MemoryCandidateJob["admittedEvidence"][number]>,
        index: r<number>,
      ) => {
        const other = returned.admittedEvidence[index];
        return (
          other !== undefined &&
          source.sourceRefId === other.sourceRefId &&
          source.occurredAt === other.occurredAt &&
          source.primary === other.primary
        );
      },
    ) ||
    !job.supersedableMemories.every(
      (
        memory: r<MemoryCandidateJob["supersedableMemories"][number]>,
        index: r<number>,
      ) => memory.id === returned.supersedableMemories[index]?.id,
    ) ||
    !job.admittedCalendarEntries.every(
      (
        entry: r<MemoryCandidateJob["admittedCalendarEntries"][number]>,
        index: r<number>,
      ) => {
        const other = returned.admittedCalendarEntries[index];
        return (
          other !== undefined &&
          entry.id === other.id &&
          entry.memoryId === other.memoryId
        );
      },
    )
  )
    return { kind: "invalid", reason: "result" };
  if (
    ![
      metadata.jobKey,
      metadata.receiptId,
      metadata.fundingGroupId,
      metadata.extractionVersion,
    ].every((id: r<string>) => OpaqueId.allows(id)) ||
    !Number.isSafeInteger(metadata.workerFence) ||
    metadata.workerFence < 0 ||
    !CanonicalUtcInstant.allows(metadata.completedAt)
  )
    return { kind: "invalid", reason: "metadata" };
  const input: CommitNoMemoryInput = {
    jobKey: metadata.jobKey,
    receiptId: metadata.receiptId,
    fundingGroupId: metadata.fundingGroupId,
    workerFence: metadata.workerFence,
    connectionId: job.connectionId,
    chat: { ...job.chat },
    sourceStartAt: job.sourceStartAt,
    sourceEndAt: job.sourceEndAt,
    sources: job.admittedEvidence.map(
      (source: r<MemoryCandidateJob["admittedEvidence"][number]>) => ({
        sourceRefId: source.sourceRefId,
        occurredAt: source.occurredAt,
        primary: source.primary,
      }),
    ),
    model: result.model,
    promptVersion: result.promptVersion,
    extractionVersion: metadata.extractionVersion,
    completedAt: metadata.completedAt,
  };
  if (Buffer.byteLength(JSON.stringify(input), "utf8") > 64 * 1024) {
    return { kind: "invalid", reason: "metadata" };
  }
  return { kind: "ready", input };
}
