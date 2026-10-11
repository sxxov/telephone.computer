import type { InvalidGroupRequest } from "@common/contracts/http/groups";
import type { createLogger } from "@server/common/platform/logger";
import { ArkErrors, type Type } from "arktype";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ApiEnvironment } from "../app";

const invalidRequest: r<InvalidGroupRequest> = { kind: "invalid_request" };

export function groupResult(
  context: Context<ApiEnvironment>,
  logger: r<ReturnType<typeof createLogger>>,
  result: r<{ kind: string }>,
  status: ContentfulStatusCode,
  groupId?: string,
): Response {
  logger.info("group.request", {
    requestId: context.get("requestId"),
    kind: result.kind,
    ...(groupId === undefined ? {} : { groupId }),
  });
  return context.json(result, status);
}

export function groupInput<S extends Type>(
  context: Context<ApiEnvironment>,
  logger: r<ReturnType<typeof createLogger>>,
  schema: S,
  value: unknown,
): S["infer"] | Response {
  const result = schema(value);
  return result instanceof ArkErrors
    ? groupResult(context, logger, invalidRequest, 400)
    : result;
}

export async function groupBody<S extends Type>(
  context: Context<ApiEnvironment>,
  logger: r<ReturnType<typeof createLogger>>,
  schema: S,
): Promise<S["infer"] | Response> {
  const text = await context.req.text();
  let value: unknown = {};
  try {
    if (text.length !== 0) value = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError)
      return groupResult(context, logger, invalidRequest, 400);
    throw error;
  }
  return groupInput(context, logger, schema, value);
}

export function groupPage<S extends Type>(
  context: Context<ApiEnvironment>,
  logger: r<ReturnType<typeof createLogger>>,
  schema: S,
): S["infer"] | Response {
  const entries = Object.entries(context.req.queries());
  if (entries.some(([, values]) => values.length !== 1))
    return groupResult(context, logger, invalidRequest, 400);
  const page = Object.fromEntries(
    entries.map(([key, values]) => [key, values[0]!]),
  );
  return groupInput(context, logger, schema, page);
}
