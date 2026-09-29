import { type } from "arktype";

import { MAX_UPLOAD_BATCH_BYTES } from "@telephone/contracts/ingest";
import {
  OpaqueId,
  SourceMessageRef,
  canonicalChatKey,
  sourcePartKey,
  type CanonicalChatRef,
} from "@telephone/contracts/source";

const MAX_STAGED_OBSERVATIONS = 100;
const MAX_STAGED_TEXT_LENGTH = 16_384;
const MAX_CHUNK_OBSERVATIONS = 25;
const MAX_CHUNK_BYTES = 262_144;

const StagingObservation = type({
  "+": "reject",
  observationId: OpaqueId,
  source: SourceMessageRef,
  occurredAt: "string.date.iso",
  observedAt: "string.date.iso",
  text: type("string").atMostLength(MAX_STAGED_TEXT_LENGTH),
});

const StagingBody = type({
  "+": "reject",
  version: "1",
  observations: StagingObservation.array()
    .atLeastLength(1)
    .atMostLength(MAX_STAGED_OBSERVATIONS),
});

export interface ProvisionalManifest {
  chunkIndex: number;
  sourceDay: string;
  timezone: "UTC";
  firstIndex: number;
  observationCount: number;
  observedBytes: number;
}

export interface DecodedStagingBody {
  bytes: Uint8Array;
  observationCount: number;
  manifests: ProvisionalManifest[];
}

export function decodeStagingBody(
  suppliedBytes: r<Uint8Array>,
  chat: r<CanonicalChatRef>,
  declaredBytes: number,
): DecodedStagingBody | null {
  if (
    suppliedBytes.byteLength < 1 ||
    suppliedBytes.byteLength > MAX_UPLOAD_BATCH_BYTES ||
    suppliedBytes.byteLength !== declaredBytes
  ) {
    return null;
  }
  const bytes = Uint8Array.from(suppliedBytes);
  let body: typeof StagingBody.infer;
  try {
    body = StagingBody.assert(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    );
  } catch {
    return null;
  }
  const chatKey = canonicalChatKey(chat);
  const observationIds = new Set<string>();
  const partRevisions = new Set<string>();
  const encoder = new TextEncoder();
  const manifests: ProvisionalManifest[] = [];
  let current: ProvisionalManifest | undefined;
  for (const [index, observation] of body.observations.entries()) {
    if (canonicalChatKey(observation.source.chat) !== chatKey) return null;
    const partRevision = JSON.stringify([
      sourcePartKey(observation.source),
      observation.source.revisionId ?? null,
    ]);
    if (
      observationIds.has(observation.observationId) ||
      partRevisions.has(partRevision)
    ) {
      return null;
    }
    observationIds.add(observation.observationId);
    partRevisions.add(partRevision);
    const occurredMs = Date.parse(observation.occurredAt);
    if (!Number.isFinite(occurredMs)) return null;
    const sourceDay = new Date(occurredMs).toISOString().slice(0, 10);
    const observedBytes = encoder.encode(
      JSON.stringify(observation),
    ).byteLength;
    if (
      current === undefined ||
      current.sourceDay !== sourceDay ||
      current.observationCount >= MAX_CHUNK_OBSERVATIONS ||
      current.observedBytes + observedBytes > MAX_CHUNK_BYTES
    ) {
      current = {
        chunkIndex: manifests.length,
        sourceDay,
        timezone: "UTC",
        firstIndex: index,
        observationCount: 0,
        observedBytes: 0,
      };
      manifests.push(current);
    }
    current.observationCount++;
    current.observedBytes += observedBytes;
  }
  return { bytes, observationCount: body.observations.length, manifests };
}
