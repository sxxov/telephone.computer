import { AssignmentChangeResult } from "@common/contracts/http/groups";
import { parseResponse } from "@common/contracts/parse-response";
import { errorFields } from "@server/common/platform/errors";
import { type } from "arktype";
import { fileURLToPath } from "node:url";
import { createAuthRequest } from "./auth-harness-process";
import { createAuthHttpClient } from "./auth-http-client";
import { signInAs } from "./fake-provider";
import { GroupCallerEvent, SafeGroupCause } from "./groups-caller-events";
import { groupUser } from "./groups-fixture";

const Configuration = type({
  kind: "'configure'",
  origin: "string.url",
  email: "string.email",
  groupId: "string",
  chats: "string[]",
  callerIndex: "number.integer >= 0",
});
let request: ReturnType<typeof createAuthRequest> | undefined;
let configuration: typeof Configuration.infer | undefined;
let client: ReturnType<typeof createAuthHttpClient> | undefined;

class GroupHttpError extends Error {
  readonly path: string;
  readonly status: number;
  readonly requestId: string | undefined;

  constructor(
    message: string,
    path: string,
    response: Response,
    options: r<ErrorOptions> = {},
  ) {
    super(message, options);
    this.name = "GroupHttpError";
    this.path = path;
    this.status = response.status;
    this.requestId = response.headers.get("x-request-id") ?? undefined;
  }
}

function send(message: r<typeof GroupCallerEvent.infer>) {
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
  client = createAuthHttpClient(ca);
  request = createAuthRequest(parsed.origin, client.request);
  const signedIn = await signInAs(request, groupUser(parsed.email));
  await signedIn.arrayBuffer();
  if (signedIn.status !== 200)
    throw new GroupHttpError(
      "Group caller could not sign in",
      "/api/auth/sign-in/social",
      signedIn,
    );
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
      const path = `/v2/groups/${configured.groupId}/assignments/${chatKey}`;
      const response = await fetchGroup(path, {}, assigned ? "PUT" : "DELETE");
      if (response.status !== 200) {
        await response.body?.cancel();
        throw new GroupHttpError(
          "Group mutation was not acknowledged",
          "/v2/groups/:groupId/assignments/:chatKey",
          response,
        );
      }
      const body: unknown = await response.json().catch((error: unknown) => {
        throw new GroupHttpError(
          "Group mutation response was not JSON",
          "/v2/groups/:groupId/assignments/:chatKey",
          response,
          { cause: error },
        );
      });
      const parsed = parseResponse(AssignmentChangeResult, body);
      if (
        parsed instanceof type.errors ||
        (parsed.kind !== "changed" && parsed.kind !== "existing")
      )
        throw new GroupHttpError(
          "Group mutation did not return a committed revision",
          "/v2/groups/:groupId/assignments/:chatKey",
          response,
        );
      return { chatKey, assigned, accessEpoch: parsed.accessEpoch };
    }),
  );
  send({ event: "done", results });
}

process.on("disconnect", () => client?.close());
process.on("message", (message: unknown) => {
  const command = type({ kind: "'start'" })(message);
  const phase: "configure" | "execute" =
    command instanceof type.errors ? "configure" : "execute";
  const work = command instanceof type.errors ? configure(message) : execute();
  void work.then(
    () => {},
    (error: unknown) => {
      client?.close();
      const cause = error instanceof Error ? error.cause : undefined;
      const safeCause = SafeGroupCause(cause);
      const stack =
        error instanceof Error
          ? error.stack
              ?.split("\n")
              .slice(1)
              .filter((line) => line.trimStart().startsWith("at "))
              .join("\n")
          : undefined;
      const failure = {
        event: "failed" as const,
        phase,
        ...errorFields(error),
        message:
          error instanceof GroupHttpError
            ? error.message
            : "Group caller operation failed",
        ...(stack === undefined ? {} : { stack }),
        ...(cause !== undefined
          ? {
              cause:
                safeCause instanceof type.errors
                  ? errorFields(cause)
                  : safeCause,
            }
          : {}),
        ...(error instanceof GroupHttpError
          ? {
              path: error.path,
              status: error.status,
              ...(error.requestId === undefined
                ? {}
                : { requestId: error.requestId }),
            }
          : {}),
      };
      process.stderr.write(`${JSON.stringify(failure)}\n`);
      send(failure);
      process.exitCode = 1;
      process.disconnect?.();
    },
  );
});
