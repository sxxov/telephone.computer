import { RegisterDeviceResult } from "@common/contracts/http/devices";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { createAuthRequest } from "./auth-harness-process";
import { createAuthHttpClient } from "./auth-http-client";
import { GROUP_PASSWORD } from "./groups-fixture";
import {
  UploadLocksCommand,
  sendUploadLocksEvent,
} from "./upload-locks-events";

const origin = process.argv[2];
const email = process.argv[3];
const installationId = process.argv[4];
if (origin === undefined || email === undefined || installationId === undefined)
  throw new Error("Missing upload-lock caller arguments");
const ca = await Bun.file(
  fileURLToPath(new URL("./auth-tls/ca-cert.pem", import.meta.url)),
).text();
const client = createAuthHttpClient(ca);
const request = createAuthRequest(origin, client.request);
const signin = await request("/api/auth/sign-in/email", {
  email,
  password: GROUP_PASSWORD,
});
if (signin.status !== 200) throw new Error("Caller signin failed");
await signin.arrayBuffer();
const registered = await request("/v2/devices", { installationId });
const device = parseResponse(RegisterDeviceResult, await registered.json());
if (
  registered.status !== 201 ||
  device instanceof type.errors ||
  device.kind !== "registered"
)
  throw new Error("Caller device registration failed");

async function perform(message: unknown) {
  const command = UploadLocksCommand.assert(message);
  if (command.kind !== "request") throw new Error("Unexpected caller command");
  const started = performance.now();
  const response = await request(
    `/v2/chats/${command.chatKey}/upload-lock`,
    command.generation === undefined ? {} : { generation: command.generation },
    command.method,
  );
  const body: unknown = await response.json();
  sendUploadLocksEvent({
    event: "response",
    id: command.id,
    status: response.status,
    body,
    durationMs: performance.now() - started,
  });
}
process.on("message", (message: unknown) => {
  void perform(message).catch((error: unknown) => {
    client.close();
    throw new Error("Upload-lock caller request failed", { cause: error });
  });
});
process.once("SIGTERM", () => {
  client.close();
  process.exit(0);
});
sendUploadLocksEvent({
  event: "caller_ready",
  deviceId: device.deviceId,
  pid: process.pid,
});
