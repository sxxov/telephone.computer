import {
  CreatePushRegistration,
  RotatePushRegistration,
  type InvalidPushRequest,
  type PushRegistrationChanged,
  type PushRegistrationCreated,
} from "@common/contracts/http/push";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors, type Type } from "arktype";
import { Hono, type Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { RelayEnvironment } from "../app";
import type { Registrations } from "../registrations";

type Result = PushRegistrationCreated | PushRegistrationChanged;
const invalidRequest: r<InvalidPushRequest> = { kind: "invalid_request" };
const status = {
  registered: 201,
  rotated: 200,
  revoked: 200,
  registration_revoked: 410,
  platform_unavailable: 409,
  unauthenticated: 401,
  invalid_request: 400,
} satisfies Record<Result["kind"] | "invalid_request", ContentfulStatusCode>;
const RegistrationId =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function respond(
  context: Context<RelayEnvironment>,
  logger: r<ReturnType<typeof createLogger>>,
  result: r<Result | InvalidPushRequest>,
): Response {
  logger.info("registration.request", {
    requestId: context.get("requestId"),
    kind: result.kind,
  });
  return context.json(result, status[result.kind]);
}

/** The JSON body validated against `schema`, or undefined for a malformed request or any query string. */
async function body<T>(
  context: Context<RelayEnvironment>,
  schema: Type<T>,
): Promise<T | undefined> {
  if (new URL(context.req.url).search !== "") return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(await context.req.text());
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const input = schema(parsed);
  return input instanceof ArkErrors ? undefined : (input as T);
}

export function createRegistrationRoutes(
  registrations: r<Registrations>,
  logger: r<ReturnType<typeof createLogger>>,
) {
  const routes = new Hono<RelayEnvironment>();
  routes.post("/", async (context) => {
    const input = await body(context, CreatePushRegistration);
    if (input === undefined) return respond(context, logger, invalidRequest);
    const result = await registrations.create(
      context.req.header("authorization"),
      input,
      context.req.raw.signal,
    );
    return respond(context, logger, result);
  });
  routes.put("/:id", async (context) => {
    const id = context.req.param("id");
    const input = await body(context, RotatePushRegistration);
    if (input === undefined) return respond(context, logger, invalidRequest);
    const result = RegistrationId.test(id)
      ? await registrations.rotate(
          id,
          context.req.header("authorization"),
          input,
          context.req.raw.signal,
        )
      : ({ kind: "unauthenticated" } as const);
    return respond(context, logger, result);
  });
  routes.delete("/:id", async (context) => {
    const id = context.req.param("id");
    if (
      new URL(context.req.url).search !== "" ||
      (await context.req.text()) !== ""
    )
      return respond(context, logger, invalidRequest);
    const result = RegistrationId.test(id)
      ? await registrations.revoke(
          id,
          context.req.header("authorization"),
          context.req.raw.signal,
        )
      : ({ kind: "unauthenticated" } as const);
    return respond(context, logger, result);
  });
  return routes;
}
