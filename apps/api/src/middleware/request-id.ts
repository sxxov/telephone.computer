import { randomUUID } from "node:crypto";
import { InternalError } from "@telephone/contracts/http/errors";
import { createMiddleware } from "hono/factory";
import type { ApiEnvironment } from "../app";

const RequestId = InternalError.get("requestId");

export function requestId() {
  return createMiddleware<ApiEnvironment>(async (context, next) => {
    const incoming = context.req.header("x-request-id");
    const id = RequestId.allows(incoming) ? incoming : randomUUID();
    context.set("requestId", id);
    context.header("x-request-id", id);
    await next();
  });
}
