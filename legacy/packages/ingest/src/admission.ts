import {
  MAX_UPLOAD_BATCH_BYTES,
  UploadObservationBody,
  type UploadBinding,
} from "@telephone/contracts/ingest";
import {
  canonicalChatKey,
  sourceParentKey,
  sourcePartKey,
} from "@telephone/contracts/source";

const MAX_CHUNK_OBSERVATIONS = 25;
const MAX_CHUNK_BYTES = 262_144;

export interface ProvisionalManifest {
  chunkIndex: number;
  partitionDay: string | null;
  dayBasis:
    "qualified_original" | "provisional_source_timestamp" | "unresolved";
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
  binding: r<UploadBinding>,
): DecodedStagingBody | null {
  if (
    suppliedBytes.byteLength < 1 ||
    suppliedBytes.byteLength > MAX_UPLOAD_BATCH_BYTES ||
    suppliedBytes.byteLength !== binding.declaredBytes
  ) {
    return null;
  }
  const bytes = Uint8Array.from(suppliedBytes);
  let body: UploadObservationBody;
  try {
    body = UploadObservationBody.assert(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    );
  } catch {
    return null;
  }
  const chatKey = canonicalChatKey(binding.chat);
  if (
    body.connectionId !== binding.connectionId ||
    body.connectionGeneration !== binding.connectionGeneration ||
    canonicalChatKey(body.chat) !== chatKey
  ) {
    return null;
  }
  const eventIds = new Set<string>();
  const partRevisions = new Set<string>();
  const encoder = new TextEncoder();
  const manifests: ProvisionalManifest[] = [];
  let current: ProvisionalManifest | undefined;
  let previousSequence = body.after;
  for (const [index, observation] of body.observations.entries()) {
    if (
      canonicalChatKey(observation.source.chat) !== chatKey ||
      (observation.kind === "message" &&
        observation.replyTo !== undefined &&
        canonicalChatKey(observation.replyTo.chat) !== chatKey) ||
      observation.sequence.length < previousSequence.length ||
      (observation.sequence.length === previousSequence.length &&
        observation.sequence <= previousSequence) ||
      observation.sequence.length > body.through.length ||
      (observation.sequence.length === body.through.length &&
        observation.sequence > body.through)
    ) {
      return null;
    }
    previousSequence = observation.sequence;
    const partRevision = JSON.stringify([
      observation.kind,
      observation.kind === "delete_message"
        ? sourceParentKey(observation.source)
        : sourcePartKey(observation.source),
      "revisionId" in observation.source ? observation.source.revisionId : null,
    ]);
    const eventIdentity = JSON.stringify([
      observation.kind,
      observation.eventId,
    ]);
    if (eventIds.has(eventIdentity) || partRevisions.has(partRevision)) {
      return null;
    }
    eventIds.add(eventIdentity);
    partRevisions.add(partRevision);
    const partitionDay =
      observation.kind === "message"
        ? observation.sourceTimestamp.slice(0, 10)
        : null;
    const dayBasis =
      observation.kind !== "message"
        ? "unresolved"
        : observation.originalMessageAt === null
          ? "provisional_source_timestamp"
          : "qualified_original";
    const observedBytes = encoder.encode(
      JSON.stringify(observation),
    ).byteLength;
    if (observedBytes > MAX_CHUNK_BYTES) return null;
    if (
      current === undefined ||
      current.partitionDay !== partitionDay ||
      current.dayBasis !== dayBasis ||
      current.observationCount >= MAX_CHUNK_OBSERVATIONS ||
      current.observedBytes + observedBytes > MAX_CHUNK_BYTES
    ) {
      current = {
        chunkIndex: manifests.length,
        partitionDay,
        dayBasis,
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
