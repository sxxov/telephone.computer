import { AssignmentChangeResult } from "@common/contracts/http/groups";
import { parseResponse } from "@common/contracts/parse-response";
import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { createAuthRequest } from "./auth-harness-process";

const Configuration = type({
  kind: "'configure'",
  origin: "string.url",
  email: "string.email",
  password: "string",
  groupId: "string",
  chats: "string[]",
  callerIndex: "number.integer >= 0",
});
let request: ReturnType<typeof createAuthRequest> | undefined;
let configuration: typeof Configuration.infer | undefined;

function send(
  message: r<{
    event: string;
    results?: { chatKey: string; assigned: boolean; accessEpoch: number }[];
  }>,
) {
  if (process.send === undefined) throw new Error("Group caller requires IPC");
  process.send(message);
}

async function configure(message: unknown) {
  const parsed = Configuration(message);
  if (parsed instanceof type.errors)
    throw new Error("Invalid group caller configuration");
  const ca = await Bun.file(
    fileURLToPath(new URL("./auth-tls/ca-cert.pem", import.meta.url)),
  ).text();
  request = createAuthRequest(parsed.origin, ca);
  const signedIn = await request("/api/auth/sign-in/email", {
    email: parsed.email,
    password: parsed.password,
  });
  if (signedIn.status !== 200)
    throw new Error("Group caller could not sign in");
  configuration = parsed;
  send({ event: "ready" });
}

async function execute() {
  if (configuration === undefined || request === undefined)
    throw new Error("Group caller was not configured");
  const configured = configuration;
  const fetchGroup = request;
  const results = await Promise.all(
    Array.from({ length: 40 }, async (_, index) => {
      const chatKey = configured.chats[index % configured.chats.length]!;
      const assigned = (configured.callerIndex + index) % 2 === 0;
      const response = await fetchGroup(
        `/v2/groups/${configured.groupId}/assignments/${chatKey}`,
        {},
        assigned ? "PUT" : "DELETE",
      );
      if (response.status !== 200)
        throw new Error("Group mutation was not acknowledged");
      const parsed = parseResponse(
        AssignmentChangeResult,
        await response.json(),
      );
      if (
        parsed instanceof type.errors ||
        (parsed.kind !== "changed" && parsed.kind !== "existing")
      )
        throw new Error("Group mutation did not return a committed revision");
      return { chatKey, assigned, accessEpoch: parsed.accessEpoch };
    }),
  );
  send({ event: "done", results });
}

process.on("message", (message: unknown) => {
  const command = type({ kind: "'start'" })(message);
  const work = command instanceof type.errors ? configure(message) : execute();
  void work.then(
    () => {},
    () => {
      send({ event: "failed" });
      process.exitCode = 1;
      process.disconnect?.();
    },
  );
});
