import { expect, test } from "bun:test";
import { createHash } from "node:crypto";

import type { IngestResource } from "@telephone/contracts/control";

import {
  deriveIngestWorkerCredential,
  ingestWorkerCredentialDigest,
  matchesIngestWorkerCredential,
} from "../../packages/control/src/ingest-worker-credentials.js";

const master = "m".repeat(32);
const resource: IngestResource = {
  slotId: "slot-a",
  workerId: "worker-a",
  machineId: "machine-a",
  volumeId: "volume-a",
  resourceGeneration: 7,
};

test("worker credential matches the versioned canonical HMAC vector", () => {
  expect(deriveIngestWorkerCredential(master, resource)).toBe(
    "23cc4626117eb478bf421600ffe159f829e872fc0299e8202f0b38ddae827dba",
  );
  const credential = deriveIngestWorkerCredential(master, resource);
  expect(credential).toMatch(/^[0-9a-f]{64}$/);
  expect(ingestWorkerCredentialDigest(credential)).toBe(
    createHash("sha256").update(credential, "utf8").digest("hex"),
  );
  expect(matchesIngestWorkerCredential(master, resource, credential)).toBe(
    true,
  );
  expect(
    matchesIngestWorkerCredential("x".repeat(32), resource, credential),
  ).toBe(false);
});

test("worker credential binds every physical resource field and generation", () => {
  const credential = deriveIngestWorkerCredential(master, resource);
  const variants: IngestResource[] = [
    { ...resource, slotId: "slot-b" },
    { ...resource, workerId: "worker-b" },
    { ...resource, machineId: "machine-b" },
    { ...resource, volumeId: "volume-b" },
    { ...resource, resourceGeneration: 8 },
  ];
  for (const variant of variants) {
    expect(matchesIngestWorkerCredential(master, variant, credential)).toBe(
      false,
    );
    expect(deriveIngestWorkerCredential(master, variant)).not.toBe(credential);
  }
});

test("worker credential rejects weak secrets and noncanonical supplied hex", () => {
  expect(() => deriveIngestWorkerCredential("short", resource)).toThrow(
    "Invalid ingest RPC secret",
  );
  expect(() => deriveIngestWorkerCredential(`${master}\n`, resource)).toThrow(
    "Invalid ingest RPC secret",
  );
  expect(matchesIngestWorkerCredential(master, resource, "A".repeat(64))).toBe(
    false,
  );
  expect(matchesIngestWorkerCredential(master, resource, "g".repeat(64))).toBe(
    false,
  );
  expect(matchesIngestWorkerCredential(master, resource, "a".repeat(63))).toBe(
    false,
  );
});
