import { createHash } from "node:crypto";
import { NativeUtcInstant } from "@telephone/contracts/ingest";
import { OpaqueId, SourceMessageRef } from "@telephone/contracts/source";

export const MAX_SOURCE_ORIGINAL_KEY_BYTES = 16384;
export const MAX_SOURCE_OPERATION_PAYLOAD_BYTES = 32768;

export function firstOriginalIdentity(
  ownerConnectionId: string,
  proposedSource: r<SourceMessageRef>,
  batchId: string,
  memberIndex: number,
) {
  const connection = OpaqueId.assert(ownerConnectionId);
  const source = SourceMessageRef.assert(proposedSource);
  const batch = OpaqueId.assert(batchId);
  if (
    source.revisionId !== undefined ||
    !Number.isInteger(memberIndex) ||
    memberIndex < 0 ||
    memberIndex > 99
  )
    throw new Error("Invalid first original identity");
  const keyPayload = JSON.stringify([
    1,
    connection,
    source.chat.network,
    source.chat.accountId,
    source.chat.realmId ?? null,
    source.chat.conversationId,
    source.messageId,
    source.partId === undefined ? [0] : [1, source.partId],
    "first_original",
    [0],
  ]);
  if (Buffer.byteLength(keyPayload, "utf8") > MAX_SOURCE_ORIGINAL_KEY_BYTES)
    throw new Error("First original identity exceeds limit");
  return {
    keyPayload,
    claimId: createHash("sha256")
      .update("telephone.source-first-original-key.v1\0")
      .update(keyPayload, "utf8")
      .digest("hex"),
    sourceRefId: createHash("sha256")
      .update("telephone.source-first-original-ref.v1\0")
      .update(keyPayload, "utf8")
      .digest("hex"),
    operationId: createHash("sha256")
      .update("telephone.source-first-original-operation.v1\0")
      .update(JSON.stringify([batch, memberIndex]), "utf8")
      .digest("hex"),
  };
}

export function exactOriginalInstant(proposed: string): string {
  const instant = NativeUtcInstant.assert(proposed);
  return `${instant.slice(0, 19)}.${instant.slice(20, -1).padEnd(9, "0")}Z`;
}

// Content equality only; this digest does not establish authorship or remote currentness.
export function firstOriginalSemanticDigest(
  ownerConnectionId: string,
  member: r<
    import("@telephone/contracts/ingest").UploadObservationBody["observations"][number]
  >,
): string | null {
  if (
    member.kind !== "message" ||
    member.source.chat.network !== "whatsapp" ||
    member.source.chat.realmId !== undefined ||
    member.source.partId === undefined ||
    member.originalMessageAt === null ||
    member.observedAt === null ||
    member.originalMessageAt !== member.sourceTimestamp ||
    member.mediaHandle !== undefined
  )
    return null;
  const identity = firstOriginalIdentity(
    ownerConnectionId,
    member.source,
    "digest",
    0,
  );
  const reply = member.replyTo;
  const payload = JSON.stringify([
    1,
    identity.keyPayload,
    exactOriginalInstant(member.originalMessageAt),
    member.senderId,
    member.text,
    reply === undefined
      ? [0]
      : [
          1,
          reply.chat.network,
          reply.chat.accountId,
          reply.chat.realmId ?? null,
          reply.chat.conversationId,
          reply.messageId,
          reply.partId === undefined ? [0] : [1, reply.partId],
          reply.revisionId === undefined ? [0] : [1, reply.revisionId],
        ],
  ]);
  return createHash("sha256")
    .update("telephone.source-first-original-content.v1\0")
    .update(payload, "utf8")
    .digest("hex");
}
