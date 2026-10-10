import { expect, test } from "bun:test";
import { join } from "node:path";
import { testTmpRoot } from "../../../tests/support/tmp.js";

import { readIngestConfig } from "../../packages/ingest/src/config.js";

const local = {
  INGEST_SLOT_ID: "synthetic-slot",
  INGEST_WORKER_ID: "synthetic-worker",
  FLY_MACHINE_ID: "synthetic-machine",
  INGEST_VOLUME_ID: "synthetic-volume",
  INGEST_RESOURCE_GENERATION: "12",
  INGEST_WORKER_CREDENTIAL: "a".repeat(64),
  INGEST_CONTROL_ORIGIN: "https://control.example.test",
  INGEST_ORIGIN: "https://worker.example.test",
  INGEST_WSS_PATH: "/internal/ingest/socket",
  INGEST_SCRATCH_DIRECTORY: join(testTmpRoot(), "telephone-ingest-scratch"),
  INGEST_BIND_HOST: "127.0.0.1",
  INGEST_TLS_CERT_PATH: join(testTmpRoot(), "telephone-ingest-tls", "cert.pem"),
  INGEST_TLS_KEY_PATH: join(testTmpRoot(), "telephone-ingest-tls", "key.pem"),
  PORT: "0",
};

test("worker config returns exact synthetic resource and private transport settings", () => {
  expect(readIngestConfig(local)).toEqual({
    resource: {
      slotId: "synthetic-slot",
      workerId: "synthetic-worker",
      machineId: "synthetic-machine",
      volumeId: "synthetic-volume",
      resourceGeneration: 12,
    },
    credential: "a".repeat(64),
    controlOrigin: "https://control.example.test",
    workerOrigin: "https://worker.example.test",
    wssPath: "/internal/ingest/socket",
    scratchDirectory: join(testTmpRoot(), "telephone-ingest-scratch"),
    bindHost: "127.0.0.1",
    tlsCertPath: join(testTmpRoot(), "telephone-ingest-tls", "cert.pem"),
    tlsKeyPath: join(testTmpRoot(), "telephone-ingest-tls", "key.pem"),
    port: 0,
  });
  expect(readIngestConfig({ ...local, PORT: "65535" }).port).toBe(65535);
  expect(
    readIngestConfig({ ...local, INGEST_WSS_PATH: `/${"a".repeat(255)}` })
      .wssPath,
  ).toHaveLength(256);
});

test("bind host is required and accepts only the two deployment values", () => {
  expect(
    readIngestConfig({ ...local, INGEST_BIND_HOST: "127.0.0.1" }).bindHost,
  ).toBe("127.0.0.1");
  expect(
    readIngestConfig({ ...local, INGEST_BIND_HOST: "0.0.0.0" }).bindHost,
  ).toBe("0.0.0.0");

  const missing = { ...local };
  Reflect.deleteProperty(missing, "INGEST_BIND_HOST");
  for (const env of [
    missing,
    { ...local, INGEST_BIND_HOST: undefined },
    { ...local, INGEST_BIND_HOST: "" },
    { ...local, INGEST_BIND_HOST: " " },
    { ...local, INGEST_BIND_HOST: "\t" },
    { ...local, INGEST_BIND_HOST: "localhost" },
    { ...local, INGEST_BIND_HOST: "::1" },
    { ...local, INGEST_BIND_HOST: "127.0.0.2" },
  ]) {
    expect(() => readIngestConfig(env)).toThrow("Invalid INGEST_BIND_HOST");
  }
});

test("worker config requires every deployment-owned setting", () => {
  for (const name of Object.keys(local)) {
    expect(() => readIngestConfig({ ...local, [name]: undefined })).toThrow();
  }
});

test("resource generation is a positive canonical safe integer", () => {
  for (const value of ["0", "01", "+1", "1.0", "1e2", "9007199254740992"]) {
    expect(() =>
      readIngestConfig({ ...local, INGEST_RESOURCE_GENERATION: value }),
    ).toThrow();
  }
  expect(
    readIngestConfig({
      ...local,
      INGEST_RESOURCE_GENERATION: "9007199254740991",
    }).resource.resourceGeneration,
  ).toBe(Number.MAX_SAFE_INTEGER);
});

test("worker credential is exactly lowercase SHA-256 hex", () => {
  for (const value of [
    "a".repeat(63),
    "a".repeat(65),
    "A".repeat(64),
    `${"a".repeat(63)}\n`,
    "g".repeat(64),
  ]) {
    expect(() =>
      readIngestConfig({ ...local, INGEST_WORKER_CREDENTIAL: value }),
    ).toThrow();
  }
});

test("control endpoint is an exact HTTPS origin", () => {
  for (const value of [
    "http://control.example.test",
    "https://control.example.test/",
    "https://control.example.test/path",
    "https://control.example.test?token=synthetic",
    "https://control.example.test#fragment",
    "https://user:pass@control.example.test",
    "not a URL",
  ]) {
    expect(() =>
      readIngestConfig({ ...local, INGEST_CONTROL_ORIGIN: value }),
    ).toThrow();
  }
});

test("worker endpoint is an exact HTTPS origin on a distinct hostname", () => {
  for (const value of [
    "http://worker.example.test",
    "https://worker.example.test/",
    "https://worker.example.test/path",
    "https://worker.example.test?token=synthetic",
    "https://worker.example.test#fragment",
    "https://user:pass@worker.example.test",
    "not a URL",
    "https://control.example.test",
    "https://control.example.test:8443",
  ]) {
    expect(() =>
      readIngestConfig({ ...local, INGEST_ORIGIN: value }),
    ).toThrow();
  }
});

test("WSS path is bounded and uses only its lowercase route alphabet", () => {
  for (const value of [
    "",
    "internal/ingest",
    "/Internal/ingest",
    "/internal/ingest?token=x",
    "/internal/ingest#fragment",
    `/${"a".repeat(256)}`,
  ]) {
    expect(() =>
      readIngestConfig({ ...local, INGEST_WSS_PATH: value }),
    ).toThrow();
  }
});

test("scratch and TLS files require canonical absolute paths", () => {
  const paths = [
    ["INGEST_SCRATCH_DIRECTORY", `${testTmpRoot()}/../tmp/scratch`],
    ["INGEST_SCRATCH_DIRECTORY", "relative/scratch"],
    ["INGEST_TLS_CERT_PATH", `${testTmpRoot()}/cert/../cert.pem`],
    ["INGEST_TLS_KEY_PATH", "relative/key.pem"],
  ] as const;
  for (const [name, value] of paths) {
    expect(() => readIngestConfig({ ...local, [name]: value })).toThrow();
  }
});

test("port is a canonical decimal from zero through 65535", () => {
  for (const value of ["-1", "01", "+1", "1.0", "65536", "65535x"]) {
    expect(() => readIngestConfig({ ...local, PORT: value })).toThrow();
  }
});
