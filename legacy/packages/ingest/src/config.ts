import { IngestResource } from "@telephone/contracts/control";
import { HexSha256 } from "@telephone/contracts/upload";
import { isAbsolute, normalize } from "node:path";

export interface IngestConfig {
  resource: IngestResource;
  credential: string;
  controlOrigin: string;
  workerOrigin: string;
  wssPath: string;
  scratchDirectory: string;
  bindHost: "127.0.0.1" | "0.0.0.0";
  tlsCertPath: string;
  tlsKeyPath: string;
  port: number;
  openAIKey?: string;
}

export function readIngestConfig(
  env: r<Record<string, string | undefined>>,
): IngestConfig {
  const required = (name: string): string => {
    const value = env[name];
    if (
      value === undefined ||
      value === "" ||
      value.trim() !== value ||
      /[\r\n]/u.test(value)
    )
      throw new Error(`Invalid ${name}`);
    return value;
  };
  const path = (name: string): string => {
    const value = required(name);
    if (
      !isAbsolute(value) ||
      normalize(value) !== value ||
      value.includes("\0")
    )
      throw new Error(`Invalid ${name}`);
    return value;
  };
  const rawGeneration = required("INGEST_RESOURCE_GENERATION");
  if (!/^[1-9][0-9]*$/u.test(rawGeneration))
    throw new Error("Invalid INGEST_RESOURCE_GENERATION");
  const resource = IngestResource.assert({
    slotId: required("INGEST_SLOT_ID"),
    workerId: required("INGEST_WORKER_ID"),
    machineId: required("FLY_MACHINE_ID"),
    volumeId: required("INGEST_VOLUME_ID"),
    resourceGeneration: Number(rawGeneration),
  });
  const credential = HexSha256.assert(required("INGEST_WORKER_CREDENTIAL"));
  const controlOrigin = required("INGEST_CONTROL_ORIGIN");
  const origin = new URL(controlOrigin);
  if (
    origin.protocol !== "https:" ||
    origin.origin !== controlOrigin ||
    origin.username !== "" ||
    origin.password !== ""
  )
    throw new Error("Invalid INGEST_CONTROL_ORIGIN");
  const workerOrigin = required("INGEST_ORIGIN");
  const worker = new URL(workerOrigin);
  if (
    worker.protocol !== "https:" ||
    worker.origin !== workerOrigin ||
    worker.username !== "" ||
    worker.password !== "" ||
    worker.hostname === origin.hostname
  )
    throw new Error("Invalid INGEST_ORIGIN");
  const wssPath = required("INGEST_WSS_PATH");
  if (!/^\/[a-z0-9/-]+$/u.test(wssPath) || wssPath.length > 256)
    throw new Error("Invalid INGEST_WSS_PATH");
  const rawPort = required("PORT");
  const bindHost = required("INGEST_BIND_HOST");
  if (bindHost !== "127.0.0.1" && bindHost !== "0.0.0.0")
    throw new Error("Invalid INGEST_BIND_HOST");
  if (!/^(?:0|[1-9][0-9]*)$/u.test(rawPort)) throw new Error("Invalid PORT");
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port > 65535) throw new Error("Invalid PORT");
  return {
    resource,
    credential,
    controlOrigin,
    workerOrigin,
    wssPath,
    scratchDirectory: path("INGEST_SCRATCH_DIRECTORY"),
    bindHost,
    tlsCertPath: path("INGEST_TLS_CERT_PATH"),
    tlsKeyPath: path("INGEST_TLS_KEY_PATH"),
    port,
    ...(env.OPENAI_API_KEY === undefined
      ? {}
      : { openAIKey: required("OPENAI_API_KEY") }),
  };
}
