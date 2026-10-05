import { createHash } from "node:crypto";
import { HexSha256 } from "@telephone/contracts/upload";
import {
  ObservedContextProof,
  ObservedContextProofTuple,
} from "@telephone/contracts/observed-work";

export interface ObservedContextBinding {
  tenantId: string;
  databaseName: string;
  batchId: string;
  snapshotId: string;
}
export interface ObservedContextUse {
  tenant_id: string;
  database_name: string;
  batch_id: string;
  member_index: number;
  snapshot_id: string;
  snapshot_ordinal: number;
  work_key: string;
}
export interface StoredObservedContextProof extends ObservedContextUse {
  proof_payload: string;
  proof_digest: string;
  created_at: string;
}

export function observedContextProofPayload(
  proof: r<ObservedContextProof>,
): string {
  ObservedContextProof.assert(proof);
  return JSON.stringify([
    proof.grantId,
    proof.socketId,
    proof.callId,
    proof.ordinal,
    proof.requestDigest,
    proof.resultDigest,
  ]);
}

export function readObservedContextProof(
  payload: string,
): ObservedContextProof | null {
  if (Buffer.byteLength(payload, "utf8") > 4096) return null;
  let proposed: unknown;
  try {
    proposed = JSON.parse(payload);
  } catch {
    return null;
  }
  if (
    !ObservedContextProofTuple.allows(proposed) ||
    JSON.stringify(proposed) !== payload
  )
    return null;
  return {
    grantId: proposed[0],
    socketId: proposed[1],
    callId: proposed[2],
    ordinal: proposed[3],
    requestDigest: proposed[4],
    resultDigest: proposed[5],
  };
}

export function observedContextProofDigest(
  binding: r<ObservedContextBinding>,
  memberIndex: number,
  workKey: string,
  proof: r<ObservedContextProof>,
): string {
  ObservedContextProof.assert(proof);
  return createHash("sha256")
    .update("telephone.observed-context-proof.v1\0")
    .update(
      JSON.stringify([
        binding.tenantId,
        binding.databaseName,
        binding.batchId,
        binding.snapshotId,
        memberIndex,
        workKey,
        [
          proof.grantId,
          proof.socketId,
          proof.callId,
          proof.ordinal,
          proof.requestDigest,
          proof.resultDigest,
        ],
      ]),
    )
    .digest("hex");
}

export function observedContextProofSetDigest(
  binding: r<ObservedContextBinding>,
  memberCount: number,
  anchorPayload: string,
  uses: r<readonly ObservedContextUse[]>,
  proofs: r<readonly StoredObservedContextProof[]>,
): string | null {
  if (
    !Number.isInteger(memberCount) ||
    memberCount < 1 ||
    memberCount > 100 ||
    uses.length !== memberCount ||
    proofs.length !== memberCount ||
    readObservedContextProof(anchorPayload) === null ||
    proofs[0]?.proof_payload !== anchorPayload
  )
    return null;
  for (let index = 0; index < memberCount; index += 1) {
    const use = uses[index];
    const saved = proofs[index];
    if (
      use === undefined ||
      saved === undefined ||
      use.member_index !== index ||
      use.snapshot_ordinal !== index ||
      saved.member_index !== index ||
      saved.snapshot_ordinal !== index ||
      use.tenant_id !== binding.tenantId ||
      saved.tenant_id !== binding.tenantId ||
      use.database_name !== binding.databaseName ||
      saved.database_name !== binding.databaseName ||
      use.batch_id !== binding.batchId ||
      saved.batch_id !== binding.batchId ||
      use.snapshot_id !== binding.snapshotId ||
      saved.snapshot_id !== binding.snapshotId ||
      use.work_key !== saved.work_key ||
      !HexSha256.allows(use.work_key)
    )
      return null;
    const proof = readObservedContextProof(saved.proof_payload);
    if (
      proof === null ||
      observedContextProofDigest(binding, index, use.work_key, proof) !==
        saved.proof_digest
    )
      return null;
  }
  return createHash("sha256")
    .update("telephone.observed-context-proof-set.v1\0")
    .update(
      JSON.stringify([
        binding.tenantId,
        binding.databaseName,
        binding.batchId,
        binding.snapshotId,
        proofs.map((proof: r<StoredObservedContextProof>) => [
          proof.member_index,
          proof.proof_digest,
        ]),
      ]),
    )
    .digest("hex");
}
