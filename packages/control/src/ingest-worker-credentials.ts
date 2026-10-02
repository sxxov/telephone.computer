import { IngestResource } from "@telephone/contracts/control";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export function deriveIngestWorkerCredential(
  master: string,
  proposed: r<IngestResource>,
): string {
  if (master.length < 32 || /[\r\n]/u.test(master))
    throw new Error("Invalid ingest RPC secret");
  const resource = IngestResource.assert(proposed);
  return createHmac("sha256", master)
    .update(
      JSON.stringify([
        "telephone.ingest-worker.v1",
        resource.slotId,
        resource.workerId,
        resource.machineId,
        resource.volumeId,
        resource.resourceGeneration,
      ]),
      "utf8",
    )
    .digest("hex");
}

export function ingestWorkerCredentialDigest(credential: string): string {
  return createHash("sha256").update(credential, "utf8").digest("hex");
}

export function matchesIngestWorkerCredential(
  master: string,
  resource: r<IngestResource>,
  supplied: string,
): boolean {
  if (!/^[0-9a-f]{64}$/.test(supplied) || supplied.length !== 64) return false;
  return timingSafeEqual(
    Buffer.from(deriveIngestWorkerCredential(master, resource), "hex"),
    Buffer.from(supplied, "hex"),
  );
}
